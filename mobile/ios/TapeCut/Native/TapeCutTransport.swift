import AVFoundation
import Foundation
#if os(iOS)
import MediaPlayer
import UIKit
#endif

// Mutable renderer state is confined to queue. Stop is guarded separately so a
// blocked prefetch can observe cancellation. Output exposes only atomic data.
private final class TapeCutPlaybackStream: @unchecked Sendable {
    let output: TapeCutOutput
    private let queue = DispatchQueue(label: "org.tapecut.playback.prefetch", qos: .userInteractive)
    private let lookaheadQueue = DispatchQueue(label: "org.tapecut.playback.lookahead", qos: .userInitiated)
    private let stopLock = NSLock()
    private var stopped = false
    private let meterLock = NSLock()
    private var trackPeaks: [String: Float] = [:]
    private var timer: DispatchSourceTimer?
    private var render: TapeCutRender
    private var window: Range<Int64>
    private var repeatRange: Bool
    private var next: Int64
    private var revision: Int64
    private var previous: (render: TapeCutRender, window: Range<Int64>, frames: Int)?
    private let failed: (Error) -> Void
    private let drained: () -> Void
    private let startupFrames = 12_288
    private let refillFrames = 4096
    private let lookaheadFrames = Int64(TapeCutDecoder.rate) * 2
    private var lastLookahead: Int64?
    private var lookingAhead = false
    private var samples = [Float](repeating: 0, count: Int(TAPECUT_BLOCK_FRAMES) * 2)
    private var from = [Float](repeating: 0, count: 480)

    init(render: TapeCutRender, window: Range<Int64>, frame: Int64, loop: Bool, revision: Int64,
         failed: @escaping (Error) -> Void, drained: @escaping () -> Void) {
        self.render = render
        self.window = window
        self.revision = revision
        next = frame
        repeatRange = loop
        self.failed = failed
        self.drained = drained
        output = TapeCutOutput(position: frame)
    }

    func prepare() async throws {
        try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<Void, Error>) in
            queue.async { [self] in
                do {
                    try render.prefetch(upcoming(from: next), cancelled: { self.isStopped })
                    try fill(to: startupFrames)
                    continuation.resume()
                } catch {
                    continuation.resume(throwing: error)
                }
            }
        }
    }

    func run() {
        queue.sync { [self] in
            guard !isStopped else { return }
            let worker = DispatchSource.makeTimerSource(queue: queue)
            worker.schedule(deadline: .now(), repeating: .milliseconds(7), leeway: .milliseconds(2))
            worker.setEventHandler { [weak self] in self?.tick() }
            worker.resume()
            timer = worker
        }
    }

    func stop() {
        stopLock.lock()
        stopped = true
        stopLock.unlock()
        queue.async { [self] in
            timer?.cancel()
            timer = nil
            previous = nil
        }
    }

    func update(render: TapeCutRender, range: Range<Int64>, loop: Bool, revision: Int64) {
        queue.async { [self] in
            guard !isStopped, revision > self.revision else { return }
            if range.contains(next) {
                previous = (self.render, window, 240)
            } else if loop && !range.isEmpty {
                next = range.lowerBound
                previous = nil
            }
            self.render = render
            window = range
            repeatRange = loop
            self.revision = revision
            lastLookahead = nil
            output.markUnfinished()
        }
    }

    private var isStopped: Bool {
        stopLock.lock()
        defer { stopLock.unlock() }
        return stopped
    }

    func meters() -> [String: Float] {
        meterLock.lock()
        defer { meterLock.unlock() }
        return trackPeaks
    }

    private func updateMeters(_ values: [String: Float]) {
        meterLock.lock()
        let previous = trackPeaks
        trackPeaks = values.reduce(into: [String: Float]()) { result, pair in
            result[pair.key] = max(pair.value, (previous[pair.key] ?? 0) * 0.88)
        }
        meterLock.unlock()
    }

    private func tick() {
        guard !isStopped else { return }
        if output.drained {
            stop()
            drained()
        } else if output.starved {
            stop()
            failed(TapeCutError("Audio preparation fell behind. Tap Play to resume."))
        } else {
            do {
                try fill(to: refillFrames)
                prefetchAhead()
            }
            catch {
                guard !isStopped else { return }
                stop()
                failed(error)
            }
        }
    }

    private func upcoming(from position: Int64) -> [Range<Int64>] {
        let first = repeatRange && position == window.upperBound ? window.lowerBound : position
        guard window.contains(first) else { return [] }
        let end = min(window.upperBound, first + lookaheadFrames)
        let wrapped = min(first, window.lowerBound + lookaheadFrames - (end - first))
        if repeatRange && wrapped > window.lowerBound {
            return [first..<end, window.lowerBound..<wrapped]
        }
        return [first..<end]
    }

    private func prefetchAhead() {
        guard !lookingAhead,
              lastLookahead.map({ abs(next - $0) >= Int64(TapeCutDecoder.rate) / 2 }) ?? true else { return }
        let windows = upcoming(from: next)
        guard !windows.isEmpty else { return }
        let current = render
        lastLookahead = next
        lookingAhead = true
        lookaheadQueue.async { [self] in
            // Lookahead is opportunistic. The producer still checks and
            // reports a decoding error if that page is needed for playback.
            try? current.prefetch(windows, cancelled: { self.isStopped })
            queue.async { [self] in lookingAhead = false }
        }
    }

    private func fill(to target: Int) throws {
        while !isStopped {
            let needed = target - Int(output.bufferedFrames)
            guard needed > 0 else { break }
            if !window.contains(next) {
                if repeatRange && !window.isEmpty { next = window.lowerBound }
                else { output.markFinished(); break }
            }
            let count = Int(min(Int64(needed), Int64(TAPECUT_BLOCK_FRAMES), window.upperBound - next))
            guard count > 0 else { output.markFinished(); break }
            try samples.withUnsafeMutableBufferPointer { [self] target in
                let meters = try render.mixMetered(window: window, start: next, frames: count,
                                                    output: target.baseAddress!, cancelled: { self.isStopped })
                if let transition = previous, transition.window.contains(next) {
                    let blend = min(count, transition.frames, Int(transition.window.upperBound - next))
                    try from.withUnsafeMutableBufferPointer { source in
                        try transition.render.mix(window: transition.window, start: next, frames: blend,
                                                  output: source.baseAddress!, cancelled: { self.isStopped })
                        for frame in 0..<blend {
                            let alpha = Float(240 - transition.frames + frame + 1) / 240
                            target[frame * 2] = source[frame * 2] + (target[frame * 2] - source[frame * 2]) * alpha
                            target[frame * 2 + 1] = source[frame * 2 + 1] + (target[frame * 2 + 1] - source[frame * 2 + 1]) * alpha
                        }
                    }
                    let left = transition.frames - blend
                    previous = left > 0 ? (transition.render, transition.window, left) : nil
                } else {
                    previous = nil
                }
                guard !isStopped else { throw TapeCutError("Playback was paused.") }
                guard output.pushFrames(target.baseAddress!, count: UInt(count), firstFrame: next) else {
                    throw TapeCutError("The audio output could not keep up. Resume playback to try again.")
                }
                if !meters.isEmpty { updateMeters(meters) }
            }
            next += Int64(count)
            if !repeatRange && next == window.upperBound {
                output.markFinished()
                break
            }
        }
    }
}

#if os(iOS)
@MainActor
final class TapeCutTransport {
    private let assets: TapeCutAssets
    private let session = AVAudioSession.sharedInstance()
    private let notices = NotificationCenter.default
    private var observers: [NSObjectProtocol] = []
    private var remoteTargets: [(MPRemoteCommand, Any)] = []
    private var stream: TapeCutPlaybackStream?
    private var generation: UInt64 = 0
    private var planSequence: Int64 = 0
    private var frame: Int64 = 0
    private var end: Int64 = 0
    private var failure: String?
    private var allowsBackground = false
    private var active = false
    private var preview = false
    private var repeatRange = false
    private var starting = false
    private var playingRevision: Int64?
    private var savedProject: TapeCutJSON?
    private var remoteUpdate: Timer?

    init(assets: TapeCutAssets) {
        self.assets = assets
        installNotifications()
        installRemoteControls()
    }

    func play(_ request: TapeCutJSON, resuming: Bool = false) async throws {
        let project = try TapeCutValue.object(request["project"])
        let arrangement = try TapeCutArrangement(project)
        guard arrangement.extent > 0 else { throw TapeCutError("Add a clip before playing the arrangement.") }
        let loop = try TapeCutValue.boolean(request["loop"] ?? false)
        let from = try TapeCutValue.integer(request["fromFrame"] ?? 0)
        let window = loop ? arrangement.loop ?? (0..<arrangement.extent) : (0..<arrangement.extent)
        let start = window.contains(from) ? from : window.lowerBound
        let token = reserveStart(frame: start, upperBound: window.upperBound, isPreview: false, loop: loop,
                                 retainProject: resuming)
        do {
            let prepared = try await TapeCutRender.arrangement(arrangement, assets: assets)
            guard token == generation else { return }
            try await activate(prepared, window: window, first: start, revision: planSequence, token: token,
                               project: project, projectRevision: arrangement.revision)
        } catch {
            guard token == generation else { return }
            invalidate(reason: error.localizedDescription)
            throw error
        }
    }

    func audition(_ request: TapeCutJSON) async throws {
        let sourceID = try TapeCutValue.identifier(request["sourceId"])
        let start = try TapeCutValue.integer(request["start"])
        let end = try TapeCutValue.integer(request["end"])
        guard end > start else { throw TapeCutError("Select a nonempty range to preview.") }
        let loop = try TapeCutValue.boolean(request["loop"] ?? false)
        let range = start..<end
        let token = reserveStart(frame: start, upperBound: end, isPreview: true, loop: loop)
        do {
            let prepared = try await TapeCutRender.selection(sourceID, range: range, assets: assets)
            guard token == generation else { return }
            try await activate(prepared, window: range, first: start, revision: 0, token: token)
        } catch {
            guard token == generation else { return }
            invalidate(reason: error.localizedDescription)
            throw error
        }
    }

    func update(_ project: TapeCutJSON, provisional: Bool) async throws {
        guard !preview, let old = savedProject,
              (project["id"] as? String) == (old["id"] as? String) else { return }
        let arrangement = try TapeCutArrangement(project)
        let savedRevision = try TapeCutValue.integer(old["revision"], limit: 9_007_199_254_740_991)
        guard provisional ? arrangement.revision == savedRevision : arrangement.revision >= savedRevision else { return }
        let window = repeatRange ? arrangement.loop ?? (0..<arrangement.extent) : (0..<arrangement.extent)
        if window.isEmpty {
            if !provisional { stop() }
            return
        }
        if !provisional {
            savedProject = project
            end = window.upperBound
            // A remote resume may be preparing the old revision. Discard that start while
            // retaining the latest plan for a subsequent user Play command.
            if starting && arrangement.revision > savedRevision { invalidate(retainProject: true) }
        }
        guard let stream, active else {
            if !provisional {
                frame = window.contains(frame) ? frame : window.lowerBound
                refreshNowPlaying()
            }
            return
        }
        let token = generation
        planSequence &+= 1
        let sequence = planSequence
        do {
            let prepared = try await TapeCutRender.arrangement(arrangement, assets: assets)
            guard token == generation, active, sequence == planSequence else { return }
            stream.update(render: prepared, range: window, loop: repeatRange, revision: sequence)
            if !provisional { playingRevision = arrangement.revision }
        } catch {
            guard token == generation, sequence == planSequence else { return }
            invalidate(reason: error.localizedDescription)
            throw error
        }
    }

    func state() -> TapeCutJSON {
        var state: TapeCutJSON = ["playing": active, "frame": stream?.output.position ?? frame,
                                   "peak": stream?.output.peak ?? 0, "trackPeaks": stream?.meters() ?? [:]]
        if let project = savedProject, let id = project["id"] as? String {
            state["projectId"] = id
            state["projectRevision"] = active ? playingRevision :
                try? TapeCutValue.integer(project["revision"], limit: 9_007_199_254_740_991)
            state["loop"] = repeatRange
        }
        if let failure { state["message"] = failure }
        return state
    }

    func background(_ enabled: Bool) {
        allowsBackground = enabled
        if !enabled {
            if UIApplication.shared.applicationState == .background { stop() }
            else if !active && savedProject != nil { stop() }
        }
        refreshNowPlaying()
    }

    func stop() { invalidate() }

    private func reserveStart(frame: Int64, upperBound: Int64, isPreview: Bool, loop: Bool,
                              retainProject: Bool = false) -> UInt64 {
        invalidate(retainProject: retainProject)
        starting = true
        planSequence = 0
        self.frame = frame
        end = upperBound
        preview = isPreview
        repeatRange = loop
        refreshNowPlaying()
        return generation
    }

    private func activate(_ render: TapeCutRender, window: Range<Int64>, first: Int64, revision: Int64,
                          token: UInt64, project: TapeCutJSON? = nil, projectRevision: Int64? = nil) async throws {
        let prepared = TapeCutPlaybackStream(render: render, window: window, frame: first, loop: repeatRange,
                                             revision: revision, failed: { [weak self] error in
            Task { @MainActor [weak self] in self?.finished(token: token, reason: error.localizedDescription) }
        }, drained: { [weak self] in
            Task { @MainActor [weak self] in self?.finished(token: token, reason: nil) }
        })
        stream = prepared
        try await prepared.prepare()
        guard token == generation else { return }
        if UIApplication.shared.applicationState != .active && (preview || !allowsBackground) {
            invalidate()
            return
        }
        try session.setCategory(.playback, mode: .default)
        try? session.setPreferredIOBufferDuration(0.01)
        try session.setActive(true)
        // AVAudioEngine can pull audio before start() returns.
        prepared.run()
        do { try prepared.output.start() }
        catch {
            prepared.stop()
            prepared.output.stop()
            try? session.setActive(false, options: .notifyOthersOnDeactivation)
            throw TapeCutError("Could not start audio output. Check your audio route and tap Play.")
        }
        active = true
        starting = false
        savedProject = project
        playingRevision = projectRevision
        refreshNowPlaying()
        remoteUpdate?.invalidate()
        remoteUpdate = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in
            Task { @MainActor [weak self] in self?.refreshNowPlaying() }
        }
    }

    private func finished(token: UInt64, reason: String?) {
        guard generation == token else { return }
        invalidate(reason: reason)
    }

    private func invalidate(reason: String? = nil, retainProject: Bool = false) {
        generation &+= 1
        if let stream {
            stream.stop()
            stream.output.stop()
            frame = stream.output.position
        }
        stream = nil
        if active { try? session.setActive(false, options: .notifyOthersOnDeactivation) }
        active = false
        starting = false
        playingRevision = nil
        if !retainProject { savedProject = nil }
        failure = reason
        remoteUpdate?.invalidate()
        remoteUpdate = nil
        refreshNowPlaying()
    }

    private func installNotifications() {
        for notice in [UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification,
                       AVAudioSession.interruptionNotification, AVAudioSession.routeChangeNotification,
                       AVAudioSession.mediaServicesWereLostNotification, AVAudioSession.mediaServicesWereResetNotification] {
            let observer = notices.addObserver(forName: notice, object: nil, queue: .main) { [weak self] event in
                Task { @MainActor [weak self] in await self?.handle(event) }
            }
            observers.append(observer)
        }
    }

    private func handle(_ event: Notification) async {
        guard stream != nil || starting else { return }
        switch event.name {
        case UIApplication.willResignActiveNotification, UIApplication.didEnterBackgroundNotification:
            if preview || !allowsBackground { invalidate() }
        case AVAudioSession.interruptionNotification:
            let type = event.userInfo?[AVAudioSessionInterruptionTypeKey] as? UInt
            if type == AVAudioSession.InterruptionType.began.rawValue {
                invalidate(reason: "Playback paused for an interruption. Tap Play to resume.")
            }
        case AVAudioSession.routeChangeNotification:
            let type = event.userInfo?[AVAudioSessionRouteChangeReasonKey] as? UInt
            if type == AVAudioSession.RouteChangeReason.oldDeviceUnavailable.rawValue {
                invalidate(reason: "Audio output disconnected. Tap Play to resume.")
            } else if type == AVAudioSession.RouteChangeReason.newDeviceAvailable.rawValue, active {
                if !preview { await restartArrangement() }
                else { invalidate(reason: "Audio output changed. Tap Preview to resume.") }
            }
        case AVAudioSession.mediaServicesWereLostNotification, AVAudioSession.mediaServicesWereResetNotification:
            invalidate(reason: "Audio services restarted. Tap Play to resume.")
        default:
            break
        }
    }

    private func restartArrangement() async {
        guard !preview, !starting, let project = savedProject else { return }
        let position = stream?.output.position ?? frame
        let loop = repeatRange
        do { try await play(["project": project, "fromFrame": position, "loop": loop], resuming: true) }
        catch { failure = error.localizedDescription }
    }

    private var remoteEligible: Bool { allowsBackground && !preview && savedProject != nil }

    private func pauseRemotely() {
        guard remoteEligible, active || starting else { return }
        invalidate(retainProject: true)
    }

    private func installRemoteControls() {
        let controls = MPRemoteCommandCenter.shared()
        let playTarget = controls.playCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.remoteEligible, !self.active else { return }
                await self.restartArrangement()
            }
            return .success
        }
        let pauseTarget = controls.pauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in self?.pauseRemotely() }
            return .success
        }
        let stopTarget = controls.stopCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.remoteEligible else { return }
                self.stop()
            }
            return .success
        }
        let toggleTarget = controls.togglePlayPauseCommand.addTarget { [weak self] _ in
            Task { @MainActor [weak self] in
                guard let self, self.remoteEligible else { return }
                if self.active || self.starting { self.pauseRemotely() }
                else { await self.restartArrangement() }
            }
            return .success
        }
        remoteTargets = [(controls.playCommand, playTarget), (controls.pauseCommand, pauseTarget),
                         (controls.stopCommand, stopTarget), (controls.togglePlayPauseCommand, toggleTarget)]
        refreshNowPlaying()
    }

    private func refreshNowPlaying() {
        let eligible = remoteEligible
        let controls = MPRemoteCommandCenter.shared()
        controls.playCommand.isEnabled = eligible && !active && !starting
        controls.pauseCommand.isEnabled = eligible && (active || starting)
        controls.stopCommand.isEnabled = eligible
        controls.togglePlayPauseCommand.isEnabled = eligible
        if eligible {
            let position = stream?.output.position ?? frame
            MPNowPlayingInfoCenter.default().nowPlayingInfo = [
                MPMediaItemPropertyTitle: "TapeCut playback",
                MPMediaItemPropertyPlaybackDuration: Double(end) / Double(TapeCutDecoder.rate),
                MPNowPlayingInfoPropertyElapsedPlaybackTime: Double(position) / Double(TapeCutDecoder.rate),
                MPNowPlayingInfoPropertyPlaybackRate: active ? 1.0 : 0.0
            ]
        } else {
            MPNowPlayingInfoCenter.default().nowPlayingInfo = nil
        }
    }
}
#endif
