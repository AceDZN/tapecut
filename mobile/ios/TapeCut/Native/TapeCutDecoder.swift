import AVFoundation
import Accelerate
import AudioToolbox
import CoreMedia
import Foundation

/// A file is decoded on a worker. Consumers receive bounded chunks of 48 kHz stereo.
// Each stream creates an independent reader against immutable asset metadata.
final class TapeCutDecoder: @unchecked Sendable {
    static let rate: Int32 = 48_000
    static let sourceLimit: Int64 = Int64(rate) * 60 * 60 * 2
    static let pageFrames: Int64 = Int64(rate) * 2
    private static let peakCount = 512

    let asset: AVURLAsset
    let track: AVAssetTrack
    let streamIndex: Int
    let frames: Int64
    let channels: Int
    let originalRate: Int
    let codec: UInt32
    let isVideo: Bool
    let cacheSuffix: String
    private let trackStart: CMTime

    init(url: URL, streamIndex requested: Int? = nil, expectedFrames: Int64? = nil) async throws {
        let asset = AVURLAsset(url: url)
        guard try await !asset.load(.hasProtectedContent) else {
            throw TapeCutError("This file is protected. Choose an unprotected audio or video file.")
        }
        let tracks = try await asset.load(.tracks)
        let audio = tracks.enumerated().filter { $0.element.mediaType == .audio }
        guard !audio.isEmpty else { throw TapeCutError("This file does not contain an audio track.") }
        for (index, track) in audio where requested == nil || requested == index {
            let descriptions = try await track.load(.formatDescriptions)
            guard let description = descriptions.first,
                  let format = CMAudioFormatDescriptionGetStreamBasicDescription(description)?.pointee,
                  [1, 2].contains(format.mChannelsPerFrame),
                  format.mSampleRate.isFinite, (8_000...384_000).contains(format.mSampleRate) else {
                continue
            }
            let range = try await track.load(.timeRange)
            let sampleRate = Int32(format.mSampleRate.rounded())
            var duration = CMTimeConvertScale(range.duration, timescale: Self.rate, method: .roundHalfAwayFromZero)
            let nativeDuration = CMTimeConvertScale(range.duration, timescale: sampleRate, method: .roundHalfAwayFromZero)
            var start = range.start
            var suffix = ""
            // AVFoundation recognizes gapless metadata in many MP3 variants,
            // but can expose all coded frames from a compatible Xing/Lavc tag.
            // Trim only when the native duration proves it hasn't done so.
            if format.mFormatID == kAudioFormatMPEGLayer3, duration.isNumeric, nativeDuration.isNumeric,
               (1...(Int64(sampleRate) * 7_200 + 8_192)).contains(nativeDuration.value),
               expectedFrames != duration.value,
               let gapless = Self.gaplessMP3(url, rate: sampleRate),
               abs(nativeDuration.value - gapless.coded) <= 1 {
                start = start + CMTime(value: gapless.encoderDelay, timescale: sampleRate)
                duration = CMTimeConvertScale(CMTime(value: gapless.audible, timescale: sampleRate),
                                              timescale: Self.rate, method: .roundHalfAwayFromZero)
                suffix = "-g\(gapless.encoderDelay)-\(duration.value)"
            }
            guard duration.isNumeric, duration.value > 0 else {
                throw TapeCutError("The audio track has no playable duration.")
            }
            guard duration.value <= Self.sourceLimit else {
                throw TapeCutError("TapeCut supports sources up to two hours. Choose a shorter file.")
            }
            guard start.isNumeric else { throw TapeCutError("This file has invalid audio timestamps.") }
            self.asset = asset
            self.track = track
            streamIndex = index
            frames = duration.value
            channels = Int(format.mChannelsPerFrame)
            originalRate = Int(format.mSampleRate.rounded())
            codec = format.mFormatID
            isVideo = tracks.contains { $0.mediaType == .video }
            cacheSuffix = suffix
            trackStart = start
            return
        }
        throw TapeCutError("Choose an audio track with one or two channels. This track layout is unsupported.")
    }

    private static func gaplessMP3(_ url: URL, rate: Int32) -> (coded: Int64, encoderDelay: Int64, audible: Int64)? {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return nil }
        defer { try? handle.close() }
        guard let header = try? handle.read(upToCount: 10), header.count == 10 else { return nil }
        var headerEnd: UInt64 = 0
        if header.starts(with: "ID3".utf8) {
            guard (2...4).contains(header[3]), header[6...9].allSatisfy({ $0 < 128 }) else { return nil }
            headerEnd = 10 + header[6...9].reduce(0) { ($0 << 7) | UInt64($1) }
            if header[3] == 4, header[5] & 0x10 != 0 { headerEnd += 10 }
            guard headerEnd <= 16 * 1_024 * 1_024 else { return nil }
        }
        guard (try? handle.seek(toOffset: headerEnd)) != nil,
              let bytes = try? handle.read(upToCount: 4_096), bytes.count >= 32 else { return nil }

        func bigEndian(_ index: Int) -> UInt32 {
            (0..<4).reduce(0) { ($0 << 8) | UInt32(bytes[index + $1]) }
        }
        for frame in 0..<(bytes.count - 31) {
            guard bytes[frame] == 0xff, bytes[frame + 1] & 0xe0 == 0xe0,
                  (bytes[frame + 1] >> 1) & 3 == 1 else { continue } // Layer III
            let version = (bytes[frame + 1] >> 3) & 3
            let sampleRate = Int((bytes[frame + 2] >> 2) & 3)
            let bitrate = (bytes[frame + 2] >> 4) & 0xf
            guard version != 1, sampleRate < 3, bitrate > 0, bitrate < 15 else { continue }
            let divisor: Int32 = version == 3 ? 1 : version == 2 ? 2 : 4
            guard [44_100, 48_000, 32_000][sampleRate] / divisor == rate else { continue }
            let singleChannel = bytes[frame + 3] >> 6 == 3
            let sideInfo = version == 3 ? (singleChannel ? 17 : 32) : (singleChannel ? 9 : 17)
            let crc = bytes[frame + 1] & 1 == 0 ? 2 : 0
            let marker = frame + 4 + sideInfo + crc
            guard marker + 12 <= bytes.count else { continue }
            let id = bigEndian(marker)
            guard id == 0x5869_6e67 || id == 0x496e_666f else { continue } // Xing and Info
            let flags = bigEndian(marker + 4)
            guard flags & 1 != 0, flags & ~UInt32(15) == 0 else { continue }
            let count = Int64(bigEndian(marker + 8))
            let tag = marker + 12 + (flags & 2 != 0 ? 4 : 0) +
                (flags & 4 != 0 ? 100 : 0) + (flags & 8 != 0 ? 4 : 0)
            guard tag + 24 <= bytes.count else { continue }
            let encoder = bigEndian(tag)
            guard [UInt32(0x4c41_4d45), 0x4c61_7663, 0x4c61_7666].contains(encoder) else { continue }
            let encoderDelay = (Int64(bytes[tag + 21]) << 4) | Int64(bytes[tag + 22] >> 4)
            let padding = (Int64(bytes[tag + 22] & 0xf) << 8) | Int64(bytes[tag + 23])
            let coded = count * (version == 3 ? 1152 : 576)
            let audible = coded - encoderDelay - padding
            guard audible > 0, encoderDelay + padding > 0 else { continue }
            return (coded, encoderDelay, audible)
        }
        return nil
    }

    typealias Samples = (_ firstFrame: Int64, _ interleaved: UnsafeBufferPointer<Float>) throws -> Void

    func analyze(initialPages: Samples? = nil, cancelled: () -> Bool = { false },
                 progress: (Double) -> Void = { _ in }) throws -> [Double] {
        let bins = min(Self.peakCount, Int(frames))
        var values = [Double](repeating: 0, count: bins)
        var lastReport: Int64 = 0
        try stream(0..<frames, cancelled: cancelled) { position, samples in
            let end = position + Int64(samples.count / 2)
            var first = position
            while first < end {
                let bin = Int(first * Int64(bins) / frames)
                let boundary = (Int64(bin + 1) * frames + Int64(bins - 1)) / Int64(bins)
                let count = min(end, boundary) - first
                let at = samples.baseAddress!.advanced(by: Int(first - position) * 2)
                var maximum: Float = 0
                vDSP_maxmgv(at, 1, &maximum, vDSP_Length(count * 2))
                values[bin] = max(values[bin], Double(maximum))
                first += count
            }
            if let initialPages, position < Self.pageFrames * 3 {
                let kept = min(samples.count, Int(Self.pageFrames * 3 - position) * 2)
                try initialPages(position, UnsafeBufferPointer(start: samples.baseAddress, count: kept))
            }
            if position - lastReport >= Int64(Self.rate) {
                progress(Double(position) / Double(frames))
                lastReport = position
            }
        }
        progress(1)
        return values
    }

    func stream(_ range: Range<Int64>, cancelled: () -> Bool = { false },
                consumer: Samples) throws {
        guard range.lowerBound >= 0, range.upperBound <= frames, !range.isEmpty else {
            throw TapeCutError("The requested audio range is outside of the source.")
        }
        // Give compressed decoders preroll for seek and resampling. Whole-second
        // boundaries align common source rates to the project clock.
        let rate = Int64(Self.rate)
        let preroll = max(0, (range.lowerBound / rate) * rate - rate)
        let decodeEnd = min(frames, range.upperBound + rate / 4)
        let reader = try AVAssetReader(asset: asset)
        reader.timeRange = CMTimeRange(
            start: trackStart + CMTime(value: preroll, timescale: Self.rate),
            duration: CMTime(value: decodeEnd - preroll, timescale: Self.rate)
        )
        let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
            AVFormatIDKey: kAudioFormatLinearPCM,
            AVSampleRateKey: Self.rate,
            AVLinearPCMBitDepthKey: 32,
            AVLinearPCMIsFloatKey: true,
            AVLinearPCMIsBigEndianKey: false,
            AVLinearPCMIsNonInterleaved: false
        ])
        output.alwaysCopiesSampleData = false
        guard reader.canAdd(output) else { throw TapeCutError("The audio codec is unsupported.") }
        reader.add(output)
        guard reader.startReading() else {
            throw TapeCutError("The audio could not be decoded. Try a different audio or video file.")
        }
        defer { if reader.status == .reading { reader.cancelReading() } }
        let chunkFrames = 16_384
        var stereo = [Float](repeating: 0, count: chunkFrames * 2)
        let silence = [Float](repeating: 0, count: chunkFrames * 2)
        var next = range.lowerBound
        var decodedSamples = false

        func writeSilence(until end: Int64) throws {
            while next < end {
                guard !cancelled() else { throw TapeCutError("Audio preparation cancelled.") }
                let count = Int(min(Int64(chunkFrames), end - next))
                try silence.withUnsafeBufferPointer { samples in
                    try consumer(next, UnsafeBufferPointer(start: samples.baseAddress, count: count * 2))
                }
                next += Int64(count)
            }
        }

        while next < range.upperBound && !cancelled() {
            // Drain each AVFoundation packet before obtaining the next one.
            let received = try autoreleasepool { () throws -> Bool in
                guard let sample = output.copyNextSampleBuffer() else { return false }
                let count = CMSampleBufferGetNumSamples(sample)
                guard count > 0, count <= 262_144,
                      let format = CMSampleBufferGetFormatDescription(sample)
                        .flatMap(CMAudioFormatDescriptionGetStreamBasicDescription)?.pointee,
                      format.mSampleRate == Double(Self.rate),
                      format.mChannelsPerFrame == channels,
                      format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
                      format.mBytesPerFrame == UInt32(channels * 4),
                      let block = CMSampleBufferGetDataBuffer(sample) else {
                    throw TapeCutError("The decoder returned an unsupported PCM layout.")
                }
                let time = CMSampleBufferGetPresentationTimeStamp(sample) - trackStart
                let timestamp = CMTimeConvertScale(time, timescale: Self.rate, method: .roundHalfAwayFromZero)
                guard timestamp.isNumeric, timestamp.value >= -rate, timestamp.value <= frames + rate else {
                    throw TapeCutError("The file contains invalid audio timestamps.")
                }
                decodedSamples = true
                let start = max(next, timestamp.value)
                let end = min(range.upperBound, timestamp.value + Int64(count))
                guard end > start else {
                    if timestamp.value >= range.upperBound { try writeSilence(until: range.upperBound) }
                    return true
                }
                try writeSilence(until: start)
                let bytes = CMBlockBufferGetDataLength(block)
                guard bytes >= count * channels * 4 else {
                    throw TapeCutError("An audio packet is incomplete.")
                }
                try block.withContiguousFloats(required: count * channels) { source in
                    while next < end {
                        let length = Int(min(end - next, Int64(chunkFrames)))
                        let offset = Int(next - timestamp.value) * channels
                        try stereo.withUnsafeMutableBufferPointer { stable in
                            for frame in 0..<length {
                                let input = offset + frame * channels
                                let left = source[input]
                                let right = channels == 2 ? source[input + 1] : left
                                stable[frame * 2] = left.isFinite ? min(32, max(-32, left)) : 0
                                stable[frame * 2 + 1] = right.isFinite ? min(32, max(-32, right)) : 0
                            }
                            try consumer(next, UnsafeBufferPointer(start: stable.baseAddress, count: length * 2))
                        }
                        next += Int64(length)
                    }
                }
                return true
            }
            if !received { break }
        }
        guard !cancelled() else { throw TapeCutError("Audio preparation cancelled.") }
        if reader.status == .failed || !decodedSamples {
            throw TapeCutError("The audio could not be decoded. The original file may be damaged.")
        }
        if next < range.upperBound {
            // AVFoundation's rate converter can omit a small tail at EOF.
            guard range.upperBound - next <= 64 else {
                throw TapeCutError("The audio ends before its stated duration. Choose another file.")
            }
            try writeSilence(until: range.upperBound)
        }
    }
}

private extension CMBlockBuffer {
    func withContiguousFloats<T>(required count: Int,
                                  _ body: (UnsafeBufferPointer<Float>) throws -> T) throws -> T {
        var contiguous = 0
        var pointer: UnsafeMutablePointer<Int8>?
        let byteCount = count * MemoryLayout<Float>.size
        let status = CMBlockBufferGetDataPointer(self, atOffset: 0, lengthAtOffsetOut: &contiguous,
                                              totalLengthOut: nil, dataPointerOut: &pointer)
        if status == kCMBlockBufferNoErr, contiguous >= byteCount, let pointer,
           Int(bitPattern: pointer) % MemoryLayout<Float>.alignment == 0 {
            let samples = UnsafeRawPointer(pointer).assumingMemoryBound(to: Float.self)
            return try body(UnsafeBufferPointer(start: samples, count: count))
        }
        return try withUnsafeTemporaryAllocation(of: Float.self, capacity: count) { copy in
            guard let base = copy.baseAddress,
                  CMBlockBufferCopyDataBytes(self, atOffset: 0, dataLength: byteCount,
                                             destination: base) == kCMBlockBufferNoErr else {
                throw TapeCutError("An audio packet could not be read.")
            }
            return try body(UnsafeBufferPointer(copy))
        }
    }
}
