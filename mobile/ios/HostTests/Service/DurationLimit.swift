import Foundation

extension ServiceCheck {
    static func verifyDurationLimit() async throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at:directory,withIntermediateDirectories:true)
        defer { try? FileManager.default.removeItem(at:directory) }
        for extra in [Int64(0),1] {
            let frames = TapeCutDecoder.sourceLimit + extra
            let file = directory.appendingPathComponent("duration-\(extra).wav")
            try TapeCutWAV.header(frames:frames).write(to:file)
            let handle = try FileHandle(forWritingTo:file)
            // A sparse PCM source exercises container timestamps without allocating
            // two hours of PCM or scanning the test volume during setup.
            try handle.truncate(atOffset:44 + UInt64(frames) * 4)
            try handle.seek(toOffset:44 + UInt64(frames - 1) * 4)
            try handle.write(contentsOf:Data([0,64,0,0]))
            try handle.close()
            if extra == 0 {
                let decoder = try await TapeCutDecoder(url:file)
                try check(decoder.frames == frames,"Two-hour source extent changed")
                var last: Float = 0
                try decoder.stream(frames - 1..<frames) { _, chunk in last = chunk[0] }
                try check(abs(last - 0.5) < 0.001,"Two-hour final sample was unavailable")
            } else {
                var rejected = false
                do { _ = try await TapeCutDecoder(url:file) }
                catch { rejected = error.localizedDescription.contains("two hours") }
                try check(rejected,"Decoder accepted a source beyond the two-hour limit")
            }
        }
        print("Sparse two-hour source returned its true final sample. Two hours plus one frame was rejected.")
    }
}
