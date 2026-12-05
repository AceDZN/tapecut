import AVFoundation
import Foundation

final class TapeCutAssets: @unchecked Sendable {
    private let store: TapeCutStore
    private let fs = FileManager.default
    private let cacheLock = NSLock()
    private let cacheLimit: Int64 = 480 * 1_024 * 1_024
    private var pages: [URL: (bytes: Int64, used: UInt64)] = [:]
    private var used: UInt64 = 0
    private var cachedBytes: Int64 = 0
    private var cacheIndexed = false
    private let analysisQueue = DispatchQueue(label: "org.tapecut.waveform-analysis", qos: .utility)
    private let analysisLock = NSLock()
    private var scheduled: Set<String> = []

    init(store: TapeCutStore) { self.store = store }

    /// Asset records address immutable bytes and a decoder stream. The visible
    /// name stays with the project's source, so duplicate imports can be renamed.
    func importMedia(_ staged: TapeCutStagedFile, name: String, stream: Int? = nil,
                     expectedFrames: Int64? = nil, expectedChannels: Int? = nil,
                     deferLongAnalysis: Bool = true,
                     cancelled: () -> Bool = { false },
                     progress: (Double) -> Void = { _ in }) async throws -> TapeCutJSON {
        defer { try? fs.removeItem(at: staged.url) }
        let decoder = try await TapeCutDecoder(url: staged.url, streamIndex: stream, expectedFrames: expectedFrames)
        guard expectedFrames == nil || expectedFrames == decoder.frames,
              expectedChannels == nil || expectedChannels == decoder.channels else {
            throw TapeCutError("This project uses an audio stream with a different duration or channel layout on this device.")
        }
        let id = UUID().uuidString.lowercased()
        let ext = TapeCutStore.safeExtension(staged.url.pathExtension)
        let relative = "\(staged.sha256)/original.\(ext)"
        let cacheKey = "\(staged.sha256)-\(decoder.streamIndex)\(decoder.cacheSuffix)"
        let deferred = deferLongAnalysis && expectedFrames == nil && decoder.frames > Int64(TapeCutDecoder.rate) * 60
        let previewFrames = deferred ? Int64(TapeCutDecoder.rate) * 10 : decoder.frames
        let peaks: [Double]
        if deferred {
            // Install only the first useful selection, then analyze the rest on
            // a utility worker against the promoted immutable original.
            try prepareFirstRange(decoder, end: previewFrames, cacheKey: cacheKey,
                                  cancelled: cancelled, progress: progress)
            peaks = []
        } else {
            peaks = try decoder.analyze(cancelled: cancelled, progress: progress)
        }

        let record: TapeCutJSON = [
            "id": id, "name": sourceName(name), "frames": decoder.frames, "channels": decoder.channels,
            "peaks": peaks, "streamIndex": decoder.streamIndex, "originalSampleRate": decoder.originalRate,
            "codec": decoder.codec, "original": relative, "sha256": staged.sha256,
            "bytes": staged.bytes, "kind": decoder.isVideo ? "video" : "audio", "decoderVersion": 1,
            "peakState": deferred ? "preparing" : "ready", "previewFrames": previewFrames
        ]
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        try store.saveAsset(record, id: id, staged: staged, originalRelative: relative)
        if deferred { scheduleAnalysis(id) }
        return sourceView(record)
    }

    func open(_ id: String) async throws -> TapeCutPCMSource {
        let record = try store.assetRecord(id)
        guard let stream = record["streamIndex"] as? Int, let relative = record["original"] as? String,
              let sha = record["sha256"] as? String, TapeCutStore.isIdentifier(sha),
              let expectedFrames = record["frames"] as? Int64 else {
            throw TapeCutError("The audio source record is incomplete. Import it again.")
        }
        let decoder = try await TapeCutDecoder(url: store.originalPath(relative), streamIndex: stream,
                                               expectedFrames: expectedFrames)
        guard decoder.frames == expectedFrames else {
            throw TapeCutError("The original's audio timeline changed. Import it again.")
        }
        return TapeCutPCMSource(id: id, cacheKey: "\(sha)-\(stream)\(decoder.cacheSuffix)", decoder: decoder)
    }

    private func sourceName(_ value: String) -> String {
        let normalized = (value as NSString).lastPathComponent.trimmingCharacters(in: .whitespacesAndNewlines)
        return normalized.isEmpty ? "Imported audio" : String(normalized.prefix(180))
    }

    private func sourceView(_ record: TapeCutJSON) -> TapeCutJSON {
        let privateKeys: Set = ["original", "decoderVersion"]
        return record.filter { !privateKeys.contains($0.key) }
    }

    func original(_ id: String) throws -> (url: URL, record: TapeCutJSON) {
        let record = try store.assetRecord(id)
        guard let relative = record["original"] as? String else {
            throw TapeCutError("Original media is missing. Import it again.")
        }
        return (try store.originalPath(relative), record)
    }

    func cachePage(_ source: TapeCutPCMSource, start: Int64, cancelled: () -> Bool) throws -> Data {
        let end = min(source.decoder.frames, start + TapeCutDecoder.pageFrames)
        guard start >= 0, end > start else { throw TapeCutError("Audio range is unavailable.") }
        let size = Int(end - start) * 8
        let path = cachePath(source.cacheKey, start: start)
        if let disk = readCache(path, expected: size) { return disk }

        var data = Data(capacity: size)
        try source.decoder.stream(start..<end, cancelled: cancelled) { _, samples in
            data.append(contentsOf: UnsafeRawBufferPointer(samples))
        }
        guard data.count == size else { throw TapeCutError("Audio preparation did not complete.") }

        // Cache failures do not affect an already decoded memory page.
        writeCache(data, to: path)
        return data
    }

    func metadata(_ ids: [String]) -> [TapeCutJSON] {
        ids.compactMap { id in
            guard let saved = try? store.assetRecord(id) else { return nil }
            let state = saved["peakState"] as? String ?? "ready"
            if state == "preparing" { scheduleAnalysis(id) }
            var summary: TapeCutJSON = ["id": id, "peakState": state, "peaks": saved["peaks"] ?? [Double]()]
            if let preview = saved["previewFrames"] { summary["previewFrames"] = preview }
            if let error = saved["peakError"] { summary["peakError"] = error }
            return summary
        }
    }

    private func scheduleAnalysis(_ id: String) {
        analysisLock.lock()
        let inserted = scheduled.insert(id).inserted
        analysisLock.unlock()
        guard inserted else { return }
        Task.detached(priority: .utility) { [self] in
            do {
                let source = try await open(id)
                try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
                    analysisQueue.async { [self] in
                        do {
                            let coarse = try source.decoder.analyze()
                            try store.updateAsset(id, values: [
                                "peaks": coarse, "peakState": "ready", "previewFrames": source.decoder.frames
                            ])
                            continuation.resume()
                        } catch {
                            continuation.resume(throwing: error)
                        }
                    }
                }
            } catch {
                try? store.updateAsset(id, values: ["peakState": "failed", "peakError": error.localizedDescription])
            }
            finishAnalysis(id)
        }
    }

    private func finishAnalysis(_ id: String) {
        analysisLock.lock()
        scheduled.remove(id)
        analysisLock.unlock()
    }

    private func prepareFirstRange(_ decoder: TapeCutDecoder, end: Int64, cacheKey: String,
                                   cancelled: () -> Bool, progress: (Double) -> Void) throws {
        var current: Int64 = 0
        var buffer = Data(capacity: Int(TapeCutDecoder.pageFrames) * 8)
        try decoder.stream(0..<end, cancelled: cancelled) { first, samples in
            let raw = UnsafeRawBufferPointer(samples)
            var offset = 0
            while offset < raw.count {
                let pageSize = Int(min(TapeCutDecoder.pageFrames, end - current)) * 8
                let length = min(raw.count - offset, pageSize - buffer.count)
                buffer.append(contentsOf: UnsafeRawBufferPointer(start: raw.baseAddress!.advanced(by: offset),
                                                                  count: length))
                offset += length
                if buffer.count == pageSize {
                    writeCache(buffer, to: cachePath(cacheKey, start: current))
                    current += Int64(pageSize / 8)
                    buffer.removeAll(keepingCapacity: true)
                }
            }
            progress(Double(first + Int64(samples.count / 2)) / Double(end))
        }
    }

    private func cachePath(_ key: String, start: Int64) -> URL {
        store.cache.appendingPathComponent("v1-\(key)-\(start).f32")
    }

    func clearCache() throws {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        let files = try fs.contentsOfDirectory(at: store.cache, includingPropertiesForKeys: nil)
        for file in files where file.pathExtension == "f32" { try fs.removeItem(at: file) }
        pages = [:]
        cachedBytes = 0
        cacheIndexed = true
    }

    private func updateIndex() {
        guard !cacheIndexed else { return }
        cacheIndexed = true
        let entries = (try? fs.contentsOfDirectory(at: store.cache, includingPropertiesForKeys: [.fileSizeKey])) ?? []
        for item in entries where item.pathExtension == "f32" {
            let bytes = Int64((try? item.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            pages[item] = (bytes, 0)
            cachedBytes += bytes
        }
    }

    private func readCache(_ path: URL, expected size: Int) -> Data? {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        updateIndex()
        guard pages[path]?.bytes == Int64(size), let data = try? Data(contentsOf: path), data.count == size else {
            return nil
        }
        used &+= 1
        pages[path] = (Int64(size), used)
        return data
    }

    private func writeCache(_ data: Data, to path: URL) {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        updateIndex()
        let size = Int64(data.count)
        let old = pages[path]?.bytes ?? 0
        let target = cacheLimit - size + old
        if cachedBytes > target { evict(to: target) }
        if (try? store.ensureSpace(size, at: store.cache)) == nil {
            evict(to: max(0, cachedBytes - 256 * 1_024 * 1_024))
        }
        guard cachedBytes <= cacheLimit - size + (pages[path]?.bytes ?? 0),
              (try? store.ensureSpace(size, at: store.cache)) != nil,
              (try? data.write(to: path, options: .atomic)) != nil else { return }
        used &+= 1
        cachedBytes += size - (pages[path]?.bytes ?? 0)
        pages[path] = (size, used)
    }

    private func evict(to target: Int64) {
        for (path, page) in pages.sorted(by: { $0.value.used < $1.value.used }) where cachedBytes > target {
            try? fs.removeItem(at: path)
            pages.removeValue(forKey: path)
            cachedBytes -= page.bytes
        }
    }

    func makeDemo() async throws -> [TapeCutJSON] {
        let names = ["0 Lead Vocals", "1 Drums", "2 Bass", "3 Guitar", "4 Keyboard"]
        let files = try names.map { name in
            guard let file = Bundle.main.url(forResource: name, withExtension: "mp3",
                                             subdirectory: "trust-the-process") else {
                throw TapeCutError("The demo audio is missing from this installation.")
            }
            return file
        }
        var sources: [TapeCutJSON] = []
        var ids: [String] = []
        do {
            for file in files {
                let staged = try store.stage(file, scope: false)
                let source = try await importMedia(staged, name: file.lastPathComponent, deferLongAnalysis: false)
                ids.append(try TapeCutValue.identifier(source["id"]))
                sources.append(source)
            }
        } catch {
            store.rollBackNewAssetRecords(ids)
            throw error
        }
        return sources
    }
}

struct TapeCutPCMSource {
    let id: String
    let cacheKey: String
    let decoder: TapeCutDecoder
}

/// Hot cache shared by the playback producer and its lookahead worker.
/// The audio callback consumes the SPSC ring and never invokes this reader.
final class TapeCutPCMReader {
    private let assets: TapeCutAssets
    private let sources: [TapeCutPCMSource]
    private let lock = NSLock()
    private struct PageKey: Hashable { let source: Int; let start: Int64 }
    private var pages: [PageKey: (data: Data, used: UInt64)] = [:]
    private var used: UInt64 = 0
    private var bytes = 0
    private let limit = 24 * 1_024 * 1_024

    init(assets: TapeCutAssets, sources: [TapeCutPCMSource]) {
        self.assets = assets
        self.sources = sources
    }

    func prefetch(_ requests: [(source: Int, start: Int64)], cancelled: () -> Bool) throws {
        var seen: Set<PageKey> = []
        for request in requests {
            guard !cancelled(), seen.count < 24 else { return }
            let key = PageKey(source: request.source, start: request.start)
            if seen.insert(key).inserted { _ = try page(key, cancelled: cancelled) }
        }
    }

    private func page(_ key: PageKey, cancelled: () -> Bool) throws -> Data {
        lock.lock()
        if let cached = pages[key] {
            used &+= 1
            pages[key] = (cached.data, used)
            lock.unlock()
            return cached.data
        }
        lock.unlock()

        // Independent decoder reads happen outside the lock. If the mixer
        // reaches a page before lookahead finishes, either result can fill it.
        let data = try assets.cachePage(sources[key.source], start: key.start, cancelled: cancelled)
        lock.lock()
        defer { lock.unlock() }
        used &+= 1
        if let cached = pages[key] {
            pages[key] = (cached.data, used)
            return cached.data
        }
        if bytes > limit - data.count {
            for (oldKey, value) in pages.sorted(by: { $0.value.used < $1.value.used }) where bytes > limit - data.count {
                pages.removeValue(forKey: oldKey)
                bytes -= value.data.count
            }
        }
        bytes += data.count
        pages[key] = (data, used)
        return data
    }

    func read(source: Int, start: Int64, frames: Int,
              output: UnsafeMutablePointer<Float>, cancelled: () -> Bool) throws {
        guard source >= 0, source < sources.count, start >= 0, frames >= 0,
              start <= sources[source].decoder.frames - Int64(frames) else {
            throw TapeCutError("A project clip refers to audio outside the original file.")
        }
        var first = start
        let end = start + Int64(frames)
        while first < end {
            let pageStart = first / TapeCutDecoder.pageFrames * TapeCutDecoder.pageFrames
            let key = PageKey(source: source, start: pageStart)
            let data = try page(key, cancelled: cancelled)
            let count = min(end - first, pageStart + TapeCutDecoder.pageFrames - first)
            let offset = Int(first - pageStart) * 8
            let destination = output.advanced(by: Int(first - start) * 2)
            _ = data.withUnsafeBytes { raw in
                memcpy(destination, raw.baseAddress!.advanced(by: offset), Int(count) * 8)
            }
            first += count
        }
    }
}
