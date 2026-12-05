import Foundation

@main
struct WaveTilesCheck {
    static func main() async throws {
        let work = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let input = work.appendingPathComponent("Sparse 12-minute source.wav")
        let total: Int64 = 720 * 48_000 + 97
        let bucket: Int64 = 128
        let tileSpan = bucket * TapeCutWaveforms.bucketsPerTile
        let index = total / tileSpan - 1
        let first = index * tileSpan
        try fixture(input, total: total, impulses: [
            (first - 1, 31_000, 0),
            (first + 7 * bucket + 3, -16_384, 4_096),
            (first + 15 * bucket, 1_024, -24_576),
            (first + tileSpan, 30_000, -512),
            (total - 1, 0, -12_288)
        ])

        let store = try TapeCutStore(root: work.appendingPathComponent("library"),
                                     cache: work.appendingPathComponent("cache"))
        let assets = TapeCutAssets(store: store)
        let record = try await assets.importMedia(store.stage(input, scope: false), name: input.lastPathComponent)
        let sourceID = try TapeCutValue.identifier(record["id"])
        expect(record["frames"] as? Int64 == total, "source has exact original coverage")
        expect(record["peakState"] as? String == "preparing", "long source is returned before the full scan")
        expect((record["peaks"] as? [Double])?.isEmpty == true, "pending overview has no fabricated peaks")
        let waveforms = TapeCutWaveforms(store: store, assets: assets)

        func request(_ level: Int64, _ index: Int64, token: String = UUID().uuidString) -> TapeCutJSON {
            ["requestId": token, "sourceId": sourceID, "bucketFrames": level, "tileIndex": index]
        }

        func checkedTile(_ tile: TapeCutJSON, start: Int64, end: Int64, bucket: Int64) -> [Float] {
            expect(tile["version"] as? Int == 1, "response identifies waveform version")
            expect(tile["sourceId"] as? String == sourceID, "response identifies source")
            expect(tile["startFrame"] as? Int64 == start, "tile starts on an absolute frame")
            expect(tile["endFrame"] as? Int64 == end, "tile reports measured coverage through EOF")
            expect(tile["bucketFrames"] as? Int64 == bucket, "response identifies its level")
            let peaks = tile["peaks"] as! [Float]
            expect(peaks.count == Int((end - start + bucket - 1) / bucket), "one peak per real bucket")
            return peaks
        }

        let tailIndex = total / tileSpan
        let tailStart = tailIndex * tileSpan
        let tail = checkedTile(try await waveforms.tiles(request(bucket, tailIndex)),
                               start: tailStart, end: total, bucket: bucket)
        expect(close(tail[0], 30_000.0 / 32768), "boundary impulse only belongs to the following tile")
        expect(close(tail.last!, 0.375), "partial final bucket includes final frame")

        let tile = checkedTile(try await waveforms.tiles(request(bucket, index)),
                               start: first, end: first + tileSpan, bucket: bucket)
        let nonzero = tile.indices.filter { tile[$0] > 0 }
        expect(nonzero == [7, 15], "detailed impulses land in their exact buckets")
        expect(close(tile[7], 0.5) && close(tile[15], 0.75), "magnitude includes negative values and both channels")

        let priorStart = first - tileSpan
        let prior = checkedTile(try await waveforms.tiles(request(bucket, index - 1)),
                                start: priorStart, end: first, bucket: bucket)
        expect(close(prior.last!, 31_000.0 / 32768), "a frame before the boundary belongs to the prior tile")

        let parentIndex = index / 2
        let parentStart = parentIndex * tileSpan * 2
        let parent = checkedTile(try await waveforms.tiles(request(bucket * 2, parentIndex)),
                                 start: parentStart, end: min(parentStart + tileSpan * 2, total), bucket: bucket * 2)
        let impulse = Int((first - parentStart) / (bucket * 2)) + 7 / 2
        expect(close(parent[impulse], 0.5), "zoomed-out magnitude remains at the same absolute position")

        let prefix = store.cache.appendingPathComponent("waveforms-v1", isDirectory: true)
        let paths = try FileManager.default.contentsOfDirectory(at: prefix, includingPropertiesForKeys: nil)
        let tilePath = paths.first { $0.lastPathComponent.hasSuffix("-\(bucket)-\(index).peaks") }!
        var corrupted = try Data(contentsOf: tilePath)
        corrupted[corrupted.count - 1] ^= 0x01
        try corrupted.write(to: tilePath)
        let regenerated = try await waveforms.tiles(request(bucket, index))
        expect(regenerated["peaks"] as? [Float] == tile, "a tile with a corrupt checksum is regenerated")
        let repaired = try Data(contentsOf: tilePath)
        expect(repaired != corrupted, "regeneration repairs on-disk coverage")

        let cancelled = request(bucket, index, token: "cancel-before-start")
        waveforms.cancel(cancelled)
        do {
            _ = try await waveforms.tiles(cancelled)
            fatalError("the service unexpectedly started a cancelled request")
        } catch is CancellationError {}

        try waveforms.clearCache()
        expect(!FileManager.default.fileExists(atPath: prefix.path), "cache deletion removes generated entries")
        expect(try assets.original(sourceID).record["id"] as? String == sourceID, "cache deletion preserves original and record")
        let reopened = TapeCutWaveforms(store: store, assets: assets)
        let restored = try await reopened.tiles(request(bucket, index))
        expect(restored["peaks"] as? [Float] == tile, "reopened service restores detail from original after clearing cache")
        var complete = false
        for _ in 0..<400 {
            let overview = assets.metadata([sourceID]).first
            if overview?["peakState"] as? String == "ready" {
                complete = (overview?["peaks"] as? [Double])?.count == 512
                break
            }
            try await Task.sleep(nanoseconds: 50_000_000)
        }
        expect(complete, "background overview completes without changing tile coverage")
        print("Waveform tiles passed: 12-minute sparse stereo WAV, exact coverage, resolution, checksum, cancellation, cache clear.")
    }

    private static func close(_ left: Float, _ right: Float) -> Bool {
        abs(left - right) < 0.0001
    }

    private static func expect(_ condition: Bool, _ message: String) {
        guard condition else { fatalError(message) }
    }

    private static func fixture(
        _ url: URL, total: Int64, impulses: [(Int64, Int16, Int16)]
    ) throws {
        var header = Data()
        header.append(contentsOf: "RIFF".utf8)
        header.appendLE(UInt32(36 + total * 4))
        header.append(contentsOf: "WAVEfmt ".utf8)
        header.appendLE(UInt32(16))
        header.appendLE(UInt16(1))
        header.appendLE(UInt16(2))
        header.appendLE(UInt32(48_000))
        header.appendLE(UInt32(192_000))
        header.appendLE(UInt16(4))
        header.appendLE(UInt16(16))
        header.append(contentsOf: "data".utf8)
        header.appendLE(UInt32(total * 4))
        try header.write(to: url)
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.truncate(atOffset: UInt64(44 + total * 4))
        for (frame, left, right) in impulses {
            var value = Data()
            value.appendLE(left)
            value.appendLE(right)
            try handle.seek(toOffset: UInt64(44 + frame * 4))
            try handle.write(contentsOf: value)
        }
    }
}

private extension Data {
    mutating func appendLE<T: FixedWidthInteger>(_ value: T) {
        var littleEndian = value.littleEndian
        Swift.withUnsafeBytes(of: &littleEndian) { append(contentsOf: $0) }
    }
}
