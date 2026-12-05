import Foundation
import CoreFoundation

enum TapeCutValue {
    static func object(_ value: Any?, _ error: String = "The project data is incomplete.") throws -> TapeCutJSON {
        guard let object = value as? TapeCutJSON else { throw TapeCutError(error) }
        return object
    }

    static func string(_ value: Any?, _ error: String = "The project data is incomplete.") throws -> String {
        guard let string = value as? String, !string.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              string.utf8.count <= 1024 else { throw TapeCutError(error) }
        return string
    }

    static func identifier(_ value: Any?) throws -> String {
        let id = try string(value)
        guard TapeCutStore.isIdentifier(id) else { throw TapeCutError("The project contains an invalid ID.") }
        return id
    }

    static func integer(_ value: Any?, limit: Int64 = TapeCutDecoder.sourceLimit) throws -> Int64 {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, number.doubleValue >= 0,
              number.doubleValue <= Double(limit),
              number.doubleValue == number.doubleValue.rounded(.towardZero) else {
            throw TapeCutError("The project contains an invalid frame position or count.")
        }
        return number.int64Value
    }

    static func gain(_ value: Any?, max: Double) throws -> Float {
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue.isFinite, (0...max).contains(number.doubleValue) else {
            throw TapeCutError("The project contains an invalid volume.")
        }
        return number.floatValue
    }

    static func boolean(_ value: Any?) throws -> Bool {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else {
            throw TapeCutError("The project contains an invalid setting.")
        }
        return number.boolValue
    }

    static func array(_ value: Any?, max: Int) throws -> [TapeCutJSON] {
        guard let array = value as? [TapeCutJSON], array.count <= max else {
            throw TapeCutError("The project exceeds TapeCut's supported size.")
        }
        return array
    }

    static func entries(_ items: [TapeCutJSON]) throws -> [String: Int] {
        var map: [String: Int] = [:]
        for (index, item) in items.enumerated() {
            let id = try identifier(item["id"])
            guard map[id] == nil else { throw TapeCutError("The project contains duplicate IDs.") }
            map[id] = index
        }
        return map
    }
}

struct TapeCutArrangement {
    static let limit: Int64 = 30 * 60 * Int64(TapeCutDecoder.rate)
    let project: TapeCutJSON
    let id: String
    let revision: Int64
    let tracks: [TapeCutJSON]
    let sources: [TapeCutJSON]
    let clips: [TapeCutJSON]
    let compiledClips: [TapeCutClip]
    let sourceIDs: [String]
    let gains: [Float]
    let master: Float
    let extent: Int64
    let loop: Range<Int64>?

    init(_ project: TapeCutJSON, qualityLimits: Bool = true) throws {
        self.project = project
        id = try TapeCutValue.identifier(project["id"])
        revision = try TapeCutValue.integer(project["revision"], limit: 9_007_199_254_740_991)
        _ = try TapeCutValue.string(project["name"])
        tracks = try TapeCutValue.array(project["tracks"], max: qualityLimits ? 8 : 128)
        sources = try TapeCutValue.array(project["sources"], max: 252)
        clips = try TapeCutValue.array(project["clips"], max: qualityLimits ? 128 : 4096)
        master = try TapeCutValue.gain(project["masterGain"], max: 1.5)
        let trackMap = try TapeCutValue.entries(tracks)
        let sourceMap = try TapeCutValue.entries(sources)
        _ = try TapeCutValue.entries(clips)
        sourceIDs = try sources.map { try TapeCutValue.identifier($0["id"]) }
        let sourceFrames = try sources.map { try TapeCutValue.integer($0["frames"]) }
        let muteSolo = try tracks.map { (try TapeCutValue.boolean($0["mute"]), try TapeCutValue.boolean($0["solo"])) }
        let hasSolo = muteSolo.contains { $0.1 }
        let gainValues = try tracks.map { try TapeCutValue.gain($0["gain"], max: 1.5) }
        let gains = zip(muteSolo, gainValues).map { audibility, gain in (hasSolo ? audibility.1 : !audibility.0) ? gain : 0 }
        self.gains = gains

        var voices: [TapeCutClip] = []
        var duration: Int64 = 0
        var events: [(position: Int64, delta: Int)] = []
        for clip in clips {
            let sourceID = try TapeCutValue.identifier(clip["sourceId"])
            let trackID = try TapeCutValue.identifier(clip["trackId"])
            guard let source = sourceMap[sourceID], let track = trackMap[trackID] else {
                throw TapeCutError("A clip's track or original media is missing.")
            }
            let position = try TapeCutValue.integer(clip["start"])
            let first = try TapeCutValue.integer(clip["inFrame"])
            let last = try TapeCutValue.integer(clip["outFrame"])
            guard last > first, last <= sourceFrames[source] else {
                throw TapeCutError("A clip extends beyond its original audio.")
            }
            let length = last - first
            guard length >= 960, position + length <= TapeCutDecoder.sourceLimit else {
                throw TapeCutError("A clip is shorter than 20 milliseconds or exceeds the supported timeline.")
            }
            let gain = try TapeCutValue.gain(clip["gain"], max: 2)
            let fadeIn = try TapeCutValue.integer(clip["fadeIn"], limit: length)
            let fadeOut = try TapeCutValue.integer(clip["fadeOut"], limit: length)
            guard fadeIn + fadeOut <= length else {
                throw TapeCutError("A clip's fades exceed its duration.")
            }
            voices.append(TapeCutClip(source: UInt32(source), track: UInt32(track), timeline_start: position,
                                      source_start: first, frames: length, fade_in: fadeIn, fade_out: fadeOut, gain: gain))
            if gains[track] > 0 && gain > 0 {
                events.append((position, 1))
                events.append((position + length, -1))
            }
            duration = max(duration, position + length)
        }
        if qualityLimits {
            guard duration <= Self.limit else { throw TapeCutError("TapeCut supports a 30-minute arrangement.") }
            var voices = 0
            for event in events.sorted(by: { $0.position == $1.position ? $0.delta < $1.delta : $0.position < $1.position }) {
                voices += event.delta
                guard voices <= 32 else { throw TapeCutError("Up to 32 clips can play at the same time.") }
            }
        }
        extent = duration
        compiledClips = voices

        if let value = project["loop"], !(value is NSNull) {
            let bounds = try TapeCutValue.object(value)
            let start = try TapeCutValue.integer(bounds["start"])
            let end = try TapeCutValue.integer(bounds["end"])
            guard end > start else { throw TapeCutError("The loop end must follow its start.") }
            loop = start..<end
        } else {
            loop = nil
        }
    }
}

final class TapeCutRender {
    let clipCount: Int
    let trackIDs: [String]
    let plan: OpaquePointer
    let sourceIDs: [String]
    let assetIdentities: [String]
    private let audibleClips: [TapeCutClip]
    private let reader: TapeCutPCMReader
    private var readError: Error?
    private var cancelled: () -> Bool = { false }
    private var meterScratch: [Float]
    private var stereoPeaks: [Float]

    static func arrangement(_ project: TapeCutArrangement, assets: TapeCutAssets) async throws -> TapeCutRender {
        // A source in the library without a clip need not be opened or decoded.
        var referenced: [String] = []
        var sourceIndex: [UInt32: UInt32] = [:]
        var clips = project.compiledClips
        for index in clips.indices {
            let clip = clips[index]
            let originalIndex = clip.source
            if sourceIndex[originalIndex] == nil {
                sourceIndex[originalIndex] = UInt32(referenced.count)
                referenced.append(project.sourceIDs[Int(originalIndex)])
            }
            clips[index].source = sourceIndex[originalIndex]!
        }
        var sources: [TapeCutPCMSource] = []
        for id in referenced { sources.append(try await assets.open(id)) }
        let tracks = try project.tracks.map { try TapeCutValue.identifier($0["id"]) }
        return try TapeCutRender(assets: assets, sources: sources, clips: clips,
                                 tracks: tracks, gains: project.gains, master: project.master)
    }

    static func selection(_ sourceID: String, range: Range<Int64>, assets: TapeCutAssets) async throws -> TapeCutRender {
        let source = try await assets.open(sourceID)
        guard range.lowerBound >= 0, range.upperBound <= source.decoder.frames, !range.isEmpty else {
            throw TapeCutError("Select a range inside the source.")
        }
        let clip = TapeCutClip(source: 0, track: 0, timeline_start: range.lowerBound,
                              source_start: range.lowerBound, frames: range.upperBound - range.lowerBound,
                              fade_in: 0, fade_out: 0, gain: 1)
        return try TapeCutRender(assets: assets, sources: [source], clips: [clip],
                                 tracks: ["source"], gains: [1], master: 1)
    }

    private init(assets: TapeCutAssets, sources: [TapeCutPCMSource], clips: [TapeCutClip],
                 tracks: [String], gains: [Float], master: Float) throws {
        guard let plan = tapecut_plan_create(clips, clips.count, gains, gains.count, master) else {
            throw TapeCutError("The audio plan could not be prepared. Check the clip ranges and levels.")
        }
        clipCount = clips.count
        trackIDs = tracks
        self.plan = plan
        reader = TapeCutPCMReader(assets: assets, sources: sources)
        audibleClips = clips.filter { $0.gain > 0 && gains[Int($0.track)] > 0 }
        sourceIDs = sources.map(\.id)
        assetIdentities = sources.map(\.cacheKey)
        meterScratch = [Float](repeating: 0, count: tracks.count * Int(TAPECUT_BLOCK_FRAMES) * 2)
        stereoPeaks = [Float](repeating: 0, count: tracks.count * 2)
    }

    deinit { tapecut_plan_destroy(plan) }

    /// Read upcoming pages without touching the mixer's mutable render state.
    func prefetch(_ windows: [Range<Int64>], cancelled: () -> Bool) throws {
        let size = TapeCutDecoder.pageFrames
        var requests: [(source: Int, start: Int64)] = []
        for window in windows {
            var upcoming: [(timeline: Int64, source: Int, start: Int64)] = []
            for clip in audibleClips {
                let first = max(window.lowerBound, clip.timeline_start)
                let end = min(window.upperBound, clip.timeline_start + clip.frames)
                guard first < end else { continue }
                let sourceFirst = clip.source_start + first - clip.timeline_start
                let sourceEnd = sourceFirst + end - first
                for page in stride(from: sourceFirst / size * size, to: sourceEnd, by: Int(size)) {
                    upcoming.append((first + max(0, page - sourceFirst), Int(clip.source), page))
                }
            }
            requests += upcoming.sorted { $0.timeline < $1.timeline }.map { ($0.source, $0.start) }
        }
        try reader.prefetch(requests, cancelled: cancelled)
    }

    func mix(window: Range<Int64>, start: Int64, frames: Int, output: UnsafeMutablePointer<Float>,
             cancelled: @escaping () -> Bool = { false }) throws {
        readError = nil
        self.cancelled = cancelled
        defer { self.cancelled = { false } }
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard tapecut_mix(plan, Self.read, context, window.lowerBound, window.upperBound,
                          start, frames, output) != 0 else {
            throw readError ?? TapeCutError("The audio could not be prepared for playback or export.")
        }
    }

    func mixMetered(window: Range<Int64>, start: Int64, frames: Int, output: UnsafeMutablePointer<Float>,
                    cancelled: @escaping () -> Bool) throws -> [String: Float] {
        readError = nil
        self.cancelled = cancelled
        defer { self.cancelled = { false } }
        let context = Unmanaged.passUnretained(self).toOpaque()
        guard tapecut_mix_with_meters(plan, Self.read, context, window.lowerBound, window.upperBound,
                                     start, frames, output, &stereoPeaks, trackIDs.count, &meterScratch) != 0 else {
            throw readError ?? TapeCutError("The audio could not be prepared for playback.")
        }
        let line = trackIDs.enumerated().map { index, id in
            (id, max(stereoPeaks[index * 2], stereoPeaks[index * 2 + 1]))
        }
        return Dictionary(uniqueKeysWithValues: line)
    }

    #if os(macOS)
    /// Verify the iOS job's checkpointed WAV against the shared native writer.
    func writeSharedReference(to url: URL, window: Range<Int64>, normalize: Bool) throws -> Double {
        let context = Unmanaged.passUnretained(self).toOpaque()
        var gain: Double = 1
        readError = nil
        guard tapecut_write_wav(plan, Self.read, context, window.lowerBound, window.upperBound,
                               normalize ? 1 : 0, -1, url.path, nil, nil, &gain) != 0 else {
            throw readError ?? TapeCutError("Could not render the shared WAV reference.")
        }
        return gain
    }
    #endif

    private static let read: TapeCutRead = { context, source, first, count, output in
        guard let context, let output else { return 0 }
        let render = Unmanaged<TapeCutRender>.fromOpaque(context).takeUnretainedValue()
        do {
            try render.reader.read(source: Int(source), start: first, frames: count,
                                   output: output, cancelled: render.cancelled)
            return 1
        } catch {
            render.readError = error
            return 0
        }
    }
}
