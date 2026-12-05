import CryptoKit
import Foundation

/// Builds source-aligned magnitude tiles on demand. Each tile contains at most 128
/// buckets. The UI receives peaks and coverage, with PCM confined to the decoder.
final class TapeCutWaveforms: @unchecked Sendable {
    static let bucketsPerTile: Int64 = 128
    private static let maxBucketFrames: Int64 = 131_072
    private static let cacheFileLimit = 4096
    private let store: TapeCutStore
    private let assets: TapeCutAssets
    private let directory: URL
    private let files = FileManager.default
    private let worker = DispatchQueue(label: "TapeCut.waveforms", qos: .utility)
    private let lock = NSLock()
    private var cacheEpoch: UInt64 = 0
    private var cachedFiles: [URL: Date]?
    private var active = Set<String>()
    private var cancelled: [String: Date] = [:]

    init(store: TapeCutStore, assets: TapeCutAssets) {
        self.store = store
        self.assets = assets
        directory = store.cache.appendingPathComponent("waveforms-v1", isDirectory: true)
    }

    func tiles(_ payload: TapeCutJSON) async throws -> TapeCutJSON {
        let request = try TapeCutValue.identifier(payload["requestId"])
        let sourceID = try TapeCutValue.identifier(payload["sourceId"])
        let bucket = try TapeCutValue.integer(payload["bucketFrames"], limit: Self.maxBucketFrames)
        let index = try TapeCutValue.integer(payload["tileIndex"])
        guard bucket >= 16, (bucket & (bucket - 1)) == 0,
              index <= TapeCutDecoder.sourceLimit / (Self.bucketsPerTile * bucket) else {
            throw TapeCutError("The requested waveform level or position is invalid.")
        }
        let epoch = try begin(request)
        defer { locked { active.remove(request); cancelled.removeValue(forKey: request) } }

        let media = try assets.original(sourceID).record
        guard let sha = media["sha256"] as? String, TapeCutStore.isIdentifier(sha),
              let stream = media["streamIndex"] as? Int,
              let total = media["frames"] as? Int64,
              let decoderVersion = media["decoderVersion"] as? Int,
              total > 0, total <= TapeCutDecoder.sourceLimit else {
            throw TapeCutError("The audio source record is incomplete. Import it again.")
        }
        let span = Self.bucketsPerTile * bucket
        let first = index * span
        let end = min(total, first + span)
        guard first < end else { throw TapeCutError("The requested waveform range is outside of the source.") }
        let key = "\(sha)-\(stream)-\(decoderVersion)-\(total)"
        let tile = Tile(key: key, bucket: bucket, index: index, total: total)
        let values: [Float]
        if let cached = read(tile) {
            values = cached
        } else if let children = coalesceChildren(tile) {
            write(children, tile: tile, epoch: epoch)
            values = children
        } else {
            try check(request)
            let source = WorkerSource(decoder: try await assets.open(sourceID).decoder)
            values = try await withCheckedThrowingContinuation { continuation in
                worker.async {
                    continuation.resume(with: Result {
                        try self.check(request)
                        if let cached = self.read(tile) { return cached }
                        let result: [Float]
                        if let children = self.coalesceChildren(tile) {
                            result = children
                        } else {
                            result = try self.measure(tile, source: source, request: request)
                        }
                        try self.check(request)
                        self.write(result, tile: tile, epoch: epoch)
                        return result
                    })
                }
            }
        }
        try check(request)
        return [
            "version": 1, "sourceId": sourceID, "tileIndex": index,
            "startFrame": first, "endFrame": end, "bucketFrames": bucket, "peaks": values,
        ]
    }

    func cancel(_ payload: TapeCutJSON) {
        guard let request = try? TapeCutValue.identifier(payload["requestId"]) else { return }
        locked {
            cancelled[request] = Date()
            // Keep early cancellations briefly in case the service start Task ran later.
            if cancelled.count > 128 {
                let inactive = cancelled.filter { !active.contains($0.key) }.sorted { $0.value < $1.value }
                for (key, _) in inactive.prefix(cancelled.count - 128) {
                    cancelled.removeValue(forKey: key)
                }
            }
        }
    }

    func clearCache() throws {
        try locked {
            cacheEpoch &+= 1
            cachedFiles = nil
            if files.fileExists(atPath: directory.path) { try files.removeItem(at: directory) }
        }
    }

    // Each request creates its own decoder and hands it off to the serial worker.
    private struct WorkerSource: @unchecked Sendable {
        let decoder: TapeCutDecoder
    }

    private struct Tile: Sendable {
        let key: String
        let bucket: Int64
        let index: Int64
        let total: Int64

        var name: String { "\(key)-\(bucket)-\(index).peaks" }
        var start: Int64 { index * bucket * TapeCutWaveforms.bucketsPerTile }
        var end: Int64 { min(total, start + bucket * TapeCutWaveforms.bucketsPerTile) }
        var count: Int { Int((end - start + bucket - 1) / bucket) }
    }

    private func measure(_ tile: Tile, source: WorkerSource, request: String) throws -> [Float] {
        var position = tile.start
        var peaks = [Float](repeating: 0, count: tile.count)
        try source.decoder.stream(tile.start..<tile.end, cancelled: { self.isCancelled(request) }) { first, samples in
            guard first == position else { throw TapeCutError("Waveform coverage is incomplete.") }
            let length = samples.count / 2
            var processed = 0
            while processed < length {
                let index = Int((position - tile.start) / tile.bucket)
                let next = tile.start + Int64(index + 1) * tile.bucket
                let count = min(length - processed, Int(next - position))
                var magnitude = peaks[index]
                for frame in processed..<(processed + count) {
                    magnitude = max(magnitude, abs(samples[frame * 2]), abs(samples[frame * 2 + 1]))
                }
                peaks[index] = magnitude
                processed += count
                position += Int64(count)
            }
        }
        guard position == tile.end else { throw TapeCutError("Waveform coverage is incomplete.") }
        return peaks
    }

    private func coalesceChildren(_ tile: Tile) -> [Float]? {
        guard tile.bucket > 16 else { return nil }
        let left = Tile(key: tile.key, bucket: tile.bucket / 2, index: tile.index * 2, total: tile.total)
        let right = Tile(key: tile.key, bucket: tile.bucket / 2, index: tile.index * 2 + 1, total: tile.total)
        guard var peaks = read(left) else { return nil }
        if right.start < tile.end {
            guard let tail = read(right) else { return nil }
            peaks.append(contentsOf: tail)
        }
        return stride(from: 0, to: peaks.count, by: 2).map {
            max(peaks[$0], $0 + 1 < peaks.count ? peaks[$0 + 1] : 0)
        }
    }

    private func begin(_ request: String) throws -> UInt64 {
        try locked {
            guard cancelled[request] == nil, !active.contains(request), active.count < 32 else {
                throw CancellationError()
            }
            active.insert(request)
            return cacheEpoch
        }
    }

    private func check(_ request: String) throws {
        if isCancelled(request) { throw CancellationError() }
    }

    private func isCancelled(_ request: String) -> Bool {
        locked { cancelled[request] != nil }
    }

    // Bytes are little endian Float32 magnitudes preceded by a SHA-256 over the
    // complete tile identity (version, source, stream, level, coverage) and values.
    private func checksum(_ tile: Tile, values: Data) -> SHA256.Digest {
        var hash = SHA256()
        hash.update(data: Data("waveforms-v1/\(tile.name)/\(tile.start)-\(tile.end)".utf8))
        hash.update(data: values)
        return hash.finalize()
    }

    private func read(_ tile: Tile) -> [Float]? {
        locked {
            let path = directory.appendingPathComponent(tile.name)
            let expected = tile.count * MemoryLayout<UInt32>.size + SHA256.Digest.byteCount
            guard (try? path.resourceValues(forKeys: [.fileSizeKey]).fileSize) == expected,
                  let data = try? Data(contentsOf: path), data.count == expected else { return nil }
            let values = Data(data.dropFirst(SHA256.Digest.byteCount))
            guard data.prefix(SHA256.Digest.byteCount).elementsEqual(checksum(tile, values: values)) else { return nil }
            cachedFiles?[path] = Date()
            return values.withUnsafeBytes { bytes in
                (0..<tile.count).map { index in
                    Float(bitPattern: UInt32(littleEndian: bytes.loadUnaligned(
                        fromByteOffset: index * MemoryLayout<UInt32>.size, as: UInt32.self)))
                }
            }
        }
    }

    private func write(_ peaks: [Float], tile: Tile, epoch: UInt64) {
        locked {
            guard cacheEpoch == epoch else { return }
            do {
                try store.makeDirectory(directory)
                if cachedFiles == nil { try indexCache() }
                let path = directory.appendingPathComponent(tile.name)
                if cachedFiles?[path] == nil, let index = cachedFiles, index.count >= Self.cacheFileLimit {
                    for (old, _) in index.sorted(by: { $0.value < $1.value }).prefix(128) {
                        try files.removeItem(at: old)
                        cachedFiles?.removeValue(forKey: old)
                    }
                }
                let values = peaks.map { $0.bitPattern.littleEndian }.withUnsafeBytes { Data($0) }
                var entry = Data(checksum(tile, values: values))
                entry.append(values)
                try store.ensureSpace(Int64(entry.count), at: directory)
                try entry.write(to: path, options: .atomic)
                cachedFiles?[path] = Date()
            } catch {
                // An unwritable or evicted cache never blocks an already measured tile.
                cachedFiles = nil
            }
        }
    }

    private func indexCache() throws {
        let entries = try files.contentsOfDirectory(
            at: directory, includingPropertiesForKeys: [.contentModificationDateKey])
        cachedFiles = Dictionary(uniqueKeysWithValues: entries.filter { $0.pathExtension == "peaks" }.map {
            ($0, (try? $0.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast)
        })
    }

    @discardableResult
    private func locked<T>(_ body: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try body()
    }
}
