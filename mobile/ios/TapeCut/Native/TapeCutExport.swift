import CryptoKit
import Foundation

extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ input: T) {
        var bytes = input.littleEndian
        Swift.withUnsafeBytes(of: &bytes) { append(contentsOf: $0) }
    }

    func u16(_ offset: Int) -> UInt16 {
        UInt16(self[offset]) | (UInt16(self[offset + 1]) << 8)
    }

    func u32(_ offset: Int) -> UInt32 {
        UInt32(u16(offset)) | (UInt32(u16(offset + 2)) << 16)
    }
}

enum TapeCutWAV {
    static let headerSize = 44

    static func header(frames: Int64) -> Data {
        let pcm = UInt32(frames * 4)
        var bytes = Data("RIFF".utf8)
        bytes.appendLE(pcm + 36)
        bytes.append(contentsOf: "WAVEfmt ".utf8)
        bytes.appendLE(UInt32(16))
        bytes.appendLE(UInt16(1))
        bytes.appendLE(UInt16(2))
        bytes.appendLE(UInt32(TapeCutDecoder.rate))
        bytes.appendLE(UInt32(TapeCutDecoder.rate * 4))
        bytes.appendLE(UInt16(4))
        bytes.appendLE(UInt16(16))
        bytes.append(contentsOf: "data".utf8)
        bytes.appendLE(pcm)
        return bytes
    }

    static func quantize(_ samples: UnsafeBufferPointer<Float>, bytes: inout Data, gain: Double,
                         peak: Double, random: inout UInt32) {
        bytes.removeAll(keepingCapacity: true)
        for value in samples {
            let first = uniform(&random)
            let second = uniform(&random)
            let dither = peak == 0 ? 0 : first - second
            let sample = (Double(value) * gain * 32_767 + dither).rounded(.toNearestOrAwayFromZero)
            bytes.appendLE(Int16(max(-32_767, min(32_767, sample))))
        }
    }

    private static func uniform(_ state: inout UInt32) -> Double {
        state ^= state << 13
        state ^= state >> 17
        state ^= state << 5
        return Double(state) / 4_294_967_296
    }

    static func validate(_ url: URL, frames: Int64) throws {
        let handle = try FileHandle(forReadingFrom: url)
        defer { try? handle.close() }
        // URL resource values may cache the pre-resume file length.
        guard try handle.seekToEnd() == UInt64(Int64(headerSize) + frames * 4) else {
            throw TapeCutError("The WAV output did not finish writing.")
        }
        try handle.seek(toOffset: 0)
        guard try handle.read(upToCount: headerSize) == header(frames: frames) else {
            throw TapeCutError("The WAV header is incomplete.")
        }
    }
}

private struct TapeCutExportRequest {
    let raw: TapeCutJSON
    let id: String
    let name: String
    let revision: Int64
    let projectID: String
    let project: TapeCutJSON
    let scope: String
    let range: Range<Int64>
    let format: String
    let kbps: Int32
    let normalize: Bool
    let source: String?
    let signature: String

    init(_ request: TapeCutJSON) throws {
        id = try TapeCutValue.identifier(request["jobId"])
        format = try TapeCutValue.string(request["format"], "Choose WAV or MP3.")
        guard format == "wav" || format == "mp3" else { throw TapeCutError("Choose WAV or MP3.") }
        name = TapeCutStore.exportName(try TapeCutValue.string(request["name"]), extension: format)
        project = try TapeCutValue.object(request["project"])
        revision = try TapeCutValue.integer(project["revision"], limit: 9_007_199_254_740_991)
        projectID = try TapeCutValue.identifier(project["id"])
        scope = try TapeCutValue.string(request["scope"])
        guard ["project", "loop", "selection"].contains(scope) else { throw TapeCutError("Choose an export range.") }
        source = scope == "selection" ? try TapeCutValue.identifier(request["sourceId"]) : nil
        let start = try TapeCutValue.integer(request["start"])
        let end = try TapeCutValue.integer(request["end"])
        guard end > start else { throw TapeCutError("Choose a nonempty range to export.") }
        range = start..<end
        let bitRate = try TapeCutValue.integer(request["kbps"] ?? 192, limit: 320)
        guard format == "wav" || [128, 192, 256, 320].contains(bitRate) else {
            throw TapeCutError("Choose 128, 192, 256 or 320 kbps.")
        }
        kbps = Int32(bitRate)
        normalize = try TapeCutValue.boolean(request["normalize"])
        let snapshot = try JSONSerialization.data(withJSONObject: request, options: .sortedKeys)
        signature = SHA256.hash(data: snapshot).map { String(format: "%02x", Int($0)) }.joined()
        raw = request
    }
}

private final class TapeCutExportRun {
    private let lock = NSLock()
    private var stopped: String?
    private var status: TapeCutJSON = ["stage": "Preparing", "progress": 0]

    var stop: String? {
        lock.lock()
        defer { lock.unlock() }
        return stopped
    }

    func stop(_ reason: String) {
        lock.lock()
        if stopped != "Cancelled" { stopped = reason }
        lock.unlock()
    }

    func report(_ stage: String, _ progress: Double) {
        lock.lock()
        status = ["stage": stage, "progress": min(1, max(0, progress))]
        lock.unlock()
    }

    func snapshot() -> TapeCutJSON {
        lock.lock()
        defer { lock.unlock() }
        return status
    }
}

final class TapeCutExport {
    private static let rendererVersion = 1
    private static let checkpointFrames: Int64 = 96_000
    private let store: TapeCutStore
    private let assets: TapeCutAssets
    private let fs = FileManager.default
    private let lock = NSLock()
    private var active: (id: String, run: TapeCutExportRun)?

    init(store: TapeCutStore, assets: TapeCutAssets) {
        self.store = store
        self.assets = assets
    }

    func render(_ payload: TapeCutJSON) async throws -> TapeCutJSON {
        let request = try TapeCutExportRequest(payload)
        let run = TapeCutExportRun()
        try begin(request.id, run: run)
        defer { end(request.id) }

        let journal = journalURL(request.id)
        let directory = store.exports.appendingPathComponent(request.id, isDirectory: true)
        try store.makeDirectory(directory)
        let rendered = directory.appendingPathComponent(request.name)
        let wav = directory.appendingPathComponent(".audio.partial")
        let encoded = directory.appendingPathComponent(".mp3.partial")

        var checkpoint: TapeCutJSON
        if let existing = try? store.readObject(journal) {
            guard existing["signature"] as? String == request.signature else {
                throw TapeCutError("This export already belongs to a different revision. Start another export.")
            }
            if let receipt = existing["receipt"] as? TapeCutJSON, (try? validate(rendered, request: request)) != nil {
                return receipt
            }
            checkpoint = existing
        } else {
            checkpoint = ["jobId": request.id, "signature": request.signature, "request": request.raw,
                          "revision": request.revision, "rendererVersion": Self.rendererVersion,
                          "phase": "Measuring", "position": 0, "peak": 0.0, "random": 0x6d2b79f5]
            try store.writeObject(checkpoint, to: journal)
        }

        do {
            try throwIfStopped(run)
            let render: TapeCutRender
            if let source = request.source {
                render = try await TapeCutRender.selection(source, range: request.range, assets: assets)
            } else {
                let project = try TapeCutArrangement(request.project)
                let declared = request.scope == "loop" ? project.loop : (0..<project.extent)
                // The JS bridge passes the explicit range as part of the snapshot.
                guard let declared, declared == request.range else {
                    throw TapeCutError("The chosen export range no longer matches this revision.")
                }
                render = try await TapeCutRender.arrangement(project, assets: assets)
            }
            try throwIfStopped(run)

            if let earlier = checkpoint["assets"] as? [String] {
                guard earlier == render.assetIdentities,
                      checkpoint["rendererVersion"] as? Int == Self.rendererVersion else {
                    throw TapeCutError("The interrupted export references different audio. Start another export.")
                }
                var validated: Set<String> = []
                for id in render.sourceIDs {
                    let record = try store.assetRecord(id)
                    let hash = try TapeCutValue.string(record["sha256"])
                    if validated.insert(hash).inserted {
                        _ = try store.verifyOriginal(id, cancelled: { run.stop != nil })
                    }
                }
            } else {
                checkpoint["assets"] = render.assetIdentities
                try store.writeObject(checkpoint, to: journal)
            }

            // A kill between promotion and journal commit can leave the final audio
            // available. Reuse it only after validating this job's exact output.
            if fs.fileExists(atPath: rendered.path), checkpoint["phase"] as? String == "Finalizing" {
                try validate(rendered, request: request)
            } else {
                try process(request, render: render, run: run, checkpoint: &checkpoint,
                            journal: journal, wav: wav, encoded: encoded, output: rendered)
            }
            let size = try rendered.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
            let peak = (checkpoint["peak"] as? Double) ?? 0
            var results: TapeCutJSON = [
                "path": "\(request.id)/\(request.name)", "name": request.name, "bytes": size, "revision": request.revision,
                "projectId": request.projectID, "scope": request.scope, "start": request.range.lowerBound,
                "end": request.range.upperBound, "format": request.format, "kbps": request.kbps,
                "appliedGain": gain(peak, request)
            ]
            if let peaks = checkpoint["outputPeaks"] as? [Double] { results["peaks"] = peaks }
            checkpoint["phase"] = "Ready"
            checkpoint["receipt"] = results
            try store.writeObject(checkpoint, to: journal)
            run.report("Ready", 1)
            try? fs.removeItem(at: wav)
            return results
        } catch {
            try? fs.removeItem(at: encoded)
            if run.stop == "Cancelled" {
                try? fs.removeItem(at: directory)
                checkpoint["phase"] = "Cancelled"
                checkpoint.removeValue(forKey: "receipt")
                try? store.writeObject(checkpoint, to: journal)
                throw TapeCutError("Export cancelled.")
            }
            // Keep the last synchronized block and immutable snapshot for retry.
            // Never replace its phase with an error state that loses the checkpoint.
            checkpoint["failure"] = run.stop == "Interrupted" ? "Export interrupted" : error.localizedDescription
            if checkpoint["phase"] as? String != "Ready" {
                try? store.writeObject(checkpoint, to: journal)
            }
            throw run.stop == "Interrupted" ? TapeCutError("Export interrupted. Resume to finish it.") : error
        }
    }

    private func process(_ request: TapeCutExportRequest, render: TapeCutRender, run: TapeCutExportRun,
                         checkpoint: inout TapeCutJSON, journal: URL, wav: URL, encoded: URL, output: URL) throws {
        let total = request.range.upperBound - request.range.lowerBound
        let isMP3 = request.format == "mp3"
        let expectedSize = Int64(TapeCutWAV.headerSize) + total * 4
        let existingSize = Int64((try? wav.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
        let mp3Reserve = isMP3 ? total * Int64(request.kbps) / 384 : 0
        try store.ensureSpace(max(0, expectedSize - existingSize) + mp3Reserve, at: store.exports)

        let phase = checkpoint["phase"] as? String ?? "Measuring"
        var peak = (checkpoint["peak"] as? Double) ?? 0
        var mix = [Float](repeating: 0, count: Int(TAPECUT_BLOCK_FRAMES) * 2)
        checkpoint.removeValue(forKey: "failure")
        if phase == "Measuring" || phase == "Cancelled" {
            var position = phase == "Measuring" ? (checkpoint["position"] as? Int64 ?? 0) : 0
            if position < 0 || position > total || phase == "Cancelled" { position = 0; peak = 0 }
            var saved = position
            while position < total {
                try throwIfStopped(run)
                let count = Int(min(Int64(TAPECUT_BLOCK_FRAMES), total - position))
                try mix.withUnsafeMutableBufferPointer { buffer in
                    try render.mix(window: request.range, start: request.range.lowerBound + position,
                                   frames: count, output: buffer.baseAddress!, cancelled: { run.stop != nil })
                }
                for index in 0..<(count * 2) { peak = max(peak, Double(abs(mix[index]))) }
                position += Int64(count)
                run.report("Measuring", 0.45 * Double(position) / Double(total))
                if position - saved >= Self.checkpointFrames {
                    checkpoint["phase"] = "Measuring"
                    checkpoint["position"] = position
                    checkpoint["peak"] = peak
                    try store.writeObject(checkpoint, to: journal)
                    saved = position
                }
            }
            checkpoint["phase"] = "Rendering"
            checkpoint["position"] = 0
            checkpoint["peak"] = peak
            checkpoint["random"] = 0x6d2b79f5
            try store.writeObject(checkpoint, to: journal)
        }

        let sampleGain = gain(peak, request)
        let current = checkpoint["phase"] as? String
        let validComplete = (current == "Encoding" || current == "Finalizing") &&
            (try? TapeCutWAV.validate(wav, frames: total)) != nil
        if !validComplete {
            var position = current == "Rendering" ? checkpoint["position"] as? Int64 ?? 0 : 0
            var random = current == "Rendering" ? checkpoint["random"] as? UInt32 ?? 0 : 0
            let peakCount = min(192, Int(total))
            var preview = (checkpoint["outputPeaks"] as? [Double]).flatMap {
                $0.count == peakCount ? $0 : nil
            }
            if position < 0 || position > total || (position > 0 && random == 0) {
                position = 0
            }
            if !fs.fileExists(atPath: wav.path), !fs.createFile(atPath: wav.path, contents: nil) {
                throw TapeCutError("Could not create the audio export. Check storage.")
            }

            let outputFile = try FileHandle(forUpdating: wav)
            defer { try? outputFile.close() }
            let header = TapeCutWAV.header(frames: total)
            let length = try outputFile.seekToEnd()
            try outputFile.seek(toOffset: 0)
            let previousHeader = try outputFile.read(upToCount: TapeCutWAV.headerSize)
            if length < UInt64(Int64(TapeCutWAV.headerSize) + position * 4) || previousHeader != header { position = 0 }
            var checksum = SHA256()
            if position > 0 {
                var remaining = position * 4
                while remaining > 0 {
                    try throwIfStopped(run)
                    let count = Int(min(remaining, 256 * 1_024))
                    guard let data = try outputFile.read(upToCount: count), data.count == count else {
                        throw TapeCutError("The interrupted WAV checkpoint could not be read.")
                    }
                    checksum.update(data: data)
                    remaining -= Int64(count)
                }
                if Self.digest(checksum) != checkpoint["pcmSHA256"] as? String { position = 0 }
            }
            if position == 0 {
                random = 0x6d2b79f5
                preview = [Double](repeating: 0, count: peakCount)
                checksum = SHA256()
                try outputFile.seek(toOffset: 0)
                try outputFile.write(contentsOf: header)
            }
            let bytes = UInt64(Int64(TapeCutWAV.headerSize) + position * 4)
            try outputFile.truncate(atOffset: bytes)
            try outputFile.seek(toOffset: bytes)
            var saved = position
            var pcm = Data(capacity: Int(TAPECUT_BLOCK_FRAMES) * 4)
            while position < total {
                try throwIfStopped(run)
                let count = Int(min(Int64(TAPECUT_BLOCK_FRAMES), total - position))
                try mix.withUnsafeMutableBufferPointer { buffer in
                    try render.mix(window: request.range, start: request.range.lowerBound + position,
                                   frames: count, output: buffer.baseAddress!, cancelled: { run.stop != nil })
                    let samples = UnsafeBufferPointer(start: buffer.baseAddress, count: count * 2)
                    TapeCutWAV.quantize(samples, bytes: &pcm, gain: sampleGain, peak: peak, random: &random)
                    if preview != nil {
                        for offset in 0..<count {
                            let bin = Int((position + Int64(offset)) * Int64(peakCount) / total)
                            let linear = Double(max(abs(samples[offset * 2]), abs(samples[offset * 2 + 1]))) * sampleGain
                            preview![bin] = max(preview![bin], min(1, linear))
                        }
                    }
                }
                try outputFile.write(contentsOf: pcm)
                checksum.update(data: pcm)
                position += Int64(count)
                run.report("Rendering", 0.45 + (isMP3 ? 0.36 : 0.53) * Double(position) / Double(total))
                if position - saved >= Self.checkpointFrames {
                    try outputFile.synchronize()
                    checkpoint["phase"] = "Rendering"
                    checkpoint["position"] = position
                    checkpoint["random"] = random
                    checkpoint["outputPeaks"] = preview
                    checkpoint["pcmSHA256"] = Self.digest(checksum)
                    try store.writeObject(checkpoint, to: journal)
                    saved = position
                }
            }
            try outputFile.synchronize()
            try TapeCutWAV.validate(wav, frames: total)
            checkpoint["position"] = total
            checkpoint["random"] = random
            checkpoint["outputPeaks"] = preview
            checkpoint["pcmSHA256"] = Self.digest(checksum)
        }

        let partial: URL
        if isMP3 {
            checkpoint["phase"] = "Encoding"
            try store.writeObject(checkpoint, to: journal)
            try throwIfStopped(run)
            try encode(wav: wav, to: encoded, request: request, run: run)
            partial = encoded
        } else {
            partial = wav
        }
        try throwIfStopped(run)
        run.report("Finalizing", 0.995)
        try validate(partial, request: request)
        checkpoint["phase"] = "Finalizing"
        try store.writeObject(checkpoint, to: journal)
        try store.replace(partial, output)
    }

    private func encode(wav: URL, to encoded: URL, request: TapeCutExportRequest, run: TapeCutExportRun) throws {
        try? fs.removeItem(at: encoded)
        guard fs.createFile(atPath: encoded.path, contents: nil) else {
            throw TapeCutError("Could not create the MP3 export. Check storage.")
        }
        let input = try FileHandle(forReadingFrom: wav)
        defer { try? input.close() }
        let output = try FileHandle(forUpdating: encoded)
        defer { try? output.close() }
        let context = Unmanaged.passUnretained(run).toOpaque()
        let status = tapecut_encode_mp3(input.fileDescriptor, output.fileDescriptor, request.kbps, { context, done, total in
            guard let context else { return 0 }
            let run = Unmanaged<TapeCutExportRun>.fromOpaque(context).takeUnretainedValue()
            guard run.stop == nil else { return 0 }
            run.report("Encoding", 0.81 + 0.18 * Double(done) / Double(max(1, total)))
            return 1
        }, context)
        try throwIfStopped(run)
        guard status == 1 else { throw TapeCutError("MP3 encoding failed. Choose WAV or retry the export.") }
        try output.synchronize()
    }

    private func validate(_ output: URL, request: TapeCutExportRequest) throws {
        if request.format == "wav" {
            try TapeCutWAV.validate(output, frames: request.range.upperBound - request.range.lowerBound)
        } else {
            let input = try FileHandle(forReadingFrom: output)
            defer { try? input.close() }
            guard let header = try input.read(upToCount: 256), header.count >= 24,
                  header[0] == 0xff, header[1] & 0xe0 == 0xe0,
                  (try output.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0) > 256 else {
                throw TapeCutError("The encoded MP3 file could not be validated.")
            }
        }
    }

    private func gain(_ peak: Double, _ request: TapeCutExportRequest) -> Double {
        let ceiling = pow(10.0, (request.format == "mp3" ? -1.5 : -1) / 20)
        return peak > 0 && (request.normalize || peak > ceiling) ? ceiling / peak : 1
    }

    private static func digest(_ hash: SHA256) -> String {
        hash.finalize().map { String(format: "%02x", Int($0)) }.joined()
    }

    func job(_ id: String) throws -> TapeCutJSON {
        if let run = activeRun(id) { return run.snapshot() }
        guard let checkpoint = try? store.readObject(journalURL(id)) else { return ["stage": "Unknown"] }
        let phase = (checkpoint["phase"] as? String) ?? "Measuring"
        switch phase {
        case "Ready":
            if let receipt = checkpoint["receipt"] as? TapeCutJSON, let handle = receipt["path"] as? String,
               (try? store.exportPath(handle)) != nil {
                return ["stage": "Ready", "progress": 1, "result": receipt]
            }
            return ["stage": "Interrupted", "resumeAvailable": false,
                    "message": "The saved export is unavailable. Render it again."]
        case "Cancelled": return ["stage": "Cancelled"]
        default:
            let position = (checkpoint["position"] as? Int64) ?? 0
            let partial = store.exports.appendingPathComponent(id).appendingPathComponent(".audio.partial")
            let size = Int64((try? partial.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0)
            let pcmCheckpoint = phase == "Rendering" && position > 0 && position <= TapeCutDecoder.sourceLimit &&
                size >= 44 + 4 * position && (checkpoint["pcmSHA256"] as? String).map(TapeCutStore.isSHA256) == true
            let resumable = pcmCheckpoint || (phase == "Measuring" && position > 0) ||
                (["Encoding", "Finalizing"].contains(phase) && size > 44)
            return ["stage": "Interrupted", "resumeAvailable": resumable,
                    "checkpointFrames": pcmCheckpoint ? position : 0,
                    "resumeMode": phase == "Encoding" ? "restartEncoding" : "continue",
                    "message": checkpoint["failure"] as? String ?? "Export interrupted."]
        }
    }

    func cancel(_ id: String) throws {
        if let run = activeRun(id) {
            run.stop("Cancelled")
            return
        }
        let journal = journalURL(id)
        guard var checkpoint = try? store.readObject(journal), checkpoint["phase"] as? String != "Ready" else { return }
        let directory = store.exports.appendingPathComponent(id, isDirectory: true)
        try? fs.removeItem(at: directory)
        checkpoint["phase"] = "Cancelled"
        try store.writeObject(checkpoint, to: journal)
    }

    func interrupt() {
        lock.lock()
        let run = active?.run
        lock.unlock()
        run?.stop("Interrupted")
    }

    private func throwIfStopped(_ run: TapeCutExportRun) throws {
        if let stop = run.stop { throw TapeCutError("Export \(stop.lowercased()).") }
    }

    private func journalURL(_ id: String) -> URL {
        store.jobs.appendingPathComponent(id).appendingPathExtension("json")
    }

    private func begin(_ id: String, run: TapeCutExportRun) throws {
        lock.lock()
        defer { lock.unlock() }
        guard active == nil else { throw TapeCutError("Wait for the current export to finish.") }
        active = (id, run)
    }

    private func end(_ id: String) {
        lock.lock()
        if active?.id == id { active = nil }
        lock.unlock()
    }

    private func activeRun(_ id: String) -> TapeCutExportRun? {
        lock.lock()
        defer { lock.unlock() }
        return active?.id == id ? active?.run : nil
    }
}
