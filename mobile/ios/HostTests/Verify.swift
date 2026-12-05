import AVFoundation
import Darwin
import Foundation

@main
struct TapeCutHostCheck {
    static func expect(_ result: @autoclosure () throws -> Bool, _ description: String) throws {
        guard try result() else { throw TapeCutError("Host check failed: " + description) }
    }

    static func main() async throws {
        setvbuf(stdout, nil, _IONBF, 0)
        let args = CommandLine.arguments
        guard args.count == 4 else { throw TapeCutError("Pass prepare or reopen, fixture directory and work directory.") }
        let fixtures = URL(fileURLWithPath: args[2], isDirectory: true)
        let directory = URL(fileURLWithPath: args[3], isDirectory: true)
        let root = directory.appendingPathComponent("support", isDirectory: true)
        let cache = directory.appendingPathComponent("cache", isDirectory: true)
        let store = try TapeCutStore(root: root, cache: cache)
        let assets = TapeCutAssets(store: store)
        let exporter = TapeCutExport(store: store, assets: assets)
        let bundle = TapeCutBundle(store: store, assets: assets)

        if args[1] == "prepare" {
            try await prepare(fixtures, store, assets, exporter, bundle)
        } else if args[1] == "reopen" {
            try await reopen(fixtures, store, assets, exporter)
        } else if ["interrupt", "resume", "resume-corrupt", "interrupt-aac", "resume-aac"].contains(args[1]) {
            try await checkpoint(args[1], store, assets, exporter)
        } else if args[1] == "long" {
            try await longSource(fixtures, store, assets)
        } else if args[1] == "provider-cancellation" {
            try await providerCancellation(fixtures, store)
        } else if args[1] == "garbage-collection" {
            try await garbageCollection(fixtures, store, assets)
        } else {
            throw TapeCutError("Unknown host test mode.")
        }
    }

    static func prepare(_ fixtures: URL, _ store: TapeCutStore, _ assets: TapeCutAssets,
                        _ exporter: TapeCutExport, _ bundle: TapeCutBundle) async throws {
        let sourceURL = fixtures.appendingPathComponent("Station.mp4")
        let importedVideo = try await assets.importMedia(store.stage(sourceURL, scope: false), name: "Station.mp4")
        try expect(importedVideo["frames"] as? Int64 == 576_000, "AAC video length at 48 kHz")
        try expect(importedVideo["channels"] as? Int == 2, "AAC video channels")
        try expect((importedVideo["bytes"] as? Int64 ?? 0) > 0, "source shows bytes without private path")
        try expect(importedVideo["kind"] as? String == "video", "native video stream identification")
        let videoID = try TapeCutValue.identifier(importedVideo["id"])
        let video = try await TapeCutRender.selection(videoID, range: 144_000..<288_000, assets: assets)
        try offlinePlayback(video, window: 144_000..<288_000, first: 149_708)
        print("Video import and exact-range AVAudioSourceNode playback passed.")

        for name in ["Door.wav", "Door.m4a", "Door.mp3", "CBR.mp3"] {
            let url = fixtures.appendingPathComponent(name)
            let source = try await assets.importMedia(store.stage(url, scope: false), name: name)
            try expect(source["frames"] as? Int64 == 144_000, "exact audio duration for " + name)
            try expect(source["channels"] as? Int == 1, "mono source metadata for " + name)
            let peaks = source["peaks"] as? [Double] ?? []
            try expect(peaks.count == 512 && peaks.contains { $0 > 0.1 }, "actual waveform for " + name)
        }
        let impulseURL = fixtures.appendingPathComponent("Impulse.mp3")
        let impulse = try await TapeCutDecoder(url: impulseURL)
        try expect(impulse.frames == 144_000, "gapless VBR MP3 duration")
        for expected in [Int64(4800), 72_000, 143_520] {
            var maximum: (position: Int64, amplitude: Float) = (-1, 0)
            try impulse.stream((expected - 200)..<(expected + 200)) { start, samples in
                for i in 0..<(samples.count / 2) where abs(samples[i * 2]) > maximum.amplitude {
                    maximum = (start + Int64(i), abs(samples[i * 2]))
                }
            }
            try expect(abs(maximum.position - expected) <= 1, "MP3 priming is removed at frame \(expected)")
        }
        for name in ["No audio.mov", "Corrupt.wav"] {
            let url = fixtures.appendingPathComponent(name)
            do {
                _ = try await assets.importMedia(store.stage(url, scope: false), name: name)
                throw TapeCutHostFailure.unexpectedSuccess
            } catch TapeCutHostFailure.unexpectedSuccess {
                throw TapeCutError("Unsupported media was accepted: " + name)
            } catch {
                try expect(!error.localizedDescription.isEmpty, "actionable rejected media")
            }
        }
        print("44.1 kHz PCM WAV, AAC/M4A and VBR MP3 import passed. No-audio and corrupt media were rejected.")

        let demo = try await assets.makeDemo()
        let demoNames = ["0 Lead Vocals.mp3", "1 Drums.mp3", "2 Bass.mp3", "3 Guitar.mp3", "4 Keyboard.mp3"]
        try expect(demo.map { $0["name"] as? String } == demoNames, "bundled demo stem names")
        for stem in demo {
            let name = stem["name"] as? String ?? ""
            try expect(stem["frames"] as? Int64 == 3_072_000, "64-second duration for " + name)
            try expect(stem["channels"] as? Int == 2, "stereo channels for " + name)
            try expect(stem["peakState"] as? String == "ready", "waveform ready for " + name)
            let peaks = stem["peaks"] as? [Double] ?? []
            try expect(peaks.count == 512 && peaks.contains { $0 > 0.02 }, "decoded waveform for " + name)
            let original = try assets.original(TapeCutValue.identifier(stem["id"]))
            let bundled = Bundle.main.resourceURL!.appendingPathComponent("trust-the-process").appendingPathComponent(name)
            try expect(FileManager.default.contentsEqual(atPath: original.url.path, andPath: bundled.path),
                       "persisted original bytes match the offline resource for " + name)
        }
        print("Trust the Process imported five offline stereo stems with decoded waveforms and durable originals.")

        let originalBundle = fixtures.appendingPathComponent("First cut.tapecut")
        var project = try await bundle.importProject(store.stage(originalBundle, scope: false))
        let arrangement = try TapeCutArrangement(project)
        try expect(arrangement.extent == 432_000 && arrangement.loop == 288_000..<432_000, "portable timeline")
        let deflated = try await bundle.importProject(store.stage(fixtures.appendingPathComponent("Deflate.tapecut"), scope: false))
        try expect(deflated["id"] as? String != project["id"] as? String, "independent project ID")
        let streaming = try await bundle.importProject(store.stage(
            fixtures.appendingPathComponent("Streaming descriptor.tapecut"), scope: false))
        try expect(try TapeCutArrangement(streaming).extent == arrangement.extent, "portable streamed ZIP descriptor")
        do {
            _ = try await bundle.importProject(store.stage(fixtures.appendingPathComponent("Unsafe.tapecut"), scope: false))
            throw TapeCutHostFailure.unexpectedSuccess
        } catch TapeCutHostFailure.unexpectedSuccess {
            throw TapeCutError("Unsafe path was accepted from archive.")
        } catch {}
        let portable = try bundle.exportProject(project)
        let portablePath = try store.exportPath(TapeCutValue.string(portable["path"]))
        let exportedZIP = try TapeCutZipReader(url: portablePath)
        try expect(exportedZIP.entries.count == 2, "portable media and manifest entry count")
        let roundTrip = try await bundle.importProject(store.stage(portablePath, scope: false))
        try expect(try TapeCutArrangement(roundTrip).extent == arrangement.extent, "bundle round trip")
        print("Shared archive imported (stored and deflate), exported, reopened and rejected traversal fixture.")

        // The second track is the imported video, underneath an existing clip.
        let videoTrack: TapeCutJSON = ["id": "video-track", "name": "Video", "color": "#22D4BD",
                                       "gain": 0.4, "mute": false, "solo": false]
        let clip: TapeCutJSON = ["id": "video-clip", "name": "Bed", "sourceId": videoID, "trackId": "video-track",
                                  "start": 288_000, "inFrame": 0, "outFrame": 144_000, "gain": 0.75,
                                  "fadeIn": 36_000, "fadeOut": 36_000]
        project["tracks"] = (project["tracks"] as! [TapeCutJSON]) + [videoTrack]
        project["clips"] = (project["clips"] as! [TapeCutJSON]) + [clip]
        project["sources"] = (project["sources"] as! [TapeCutJSON]) + [importedVideo]
        project["revision"] = 2
        project["masterGain"] = 0.9
        let state: TapeCutJSON = ["version": 1, "projects": [project], "settings": ["background": false]]
        try store.saveState(state)
        let mix = try await TapeCutRender.arrangement(TapeCutArrangement(project), assets: assets)
        try offlinePlayback(mix, window: 288_000..<432_000, first: 345_643)

        let wav = try await exporter.render(request(project, job: "host-loop-wav", scope: "loop",
                                                    start: 288_000, end: 432_000, format: "wav"))
        let wavURL = try store.exportPath(TapeCutValue.string(wav["path"]))
        try TapeCutWAV.validate(wavURL, frames: 144_000)
        try expect((wav["bytes"] as? Int) == 576_044, "exact stereo PCM16 WAV size")
        try expect((wav["peaks"] as? [Double])?.max() ?? 0 > 0.5, "render preview peaks")
        try expect((try exporter.job("host-loop-wav")["stage"] as? String) == "Ready", "persisted export ready")
        let reference = store.staging.appendingPathComponent("shared-reference.wav")
        defer { try? FileManager.default.removeItem(at: reference) }
        _ = try mix.writeSharedReference(to: reference, window: 288_000..<432_000, normalize: true)
        try expect(try Data(contentsOf: wavURL) == Data(contentsOf: reference), "iOS WAV matches shared writer exactly")
        let mp3 = try await exporter.render(request(project, job: "host-selection-mp3", scope: "selection",
                                                    start: 144_000, end: 288_000, format: "mp3", source: videoID))
        let mp3URL = try store.exportPath(TapeCutValue.string(mp3["path"]))
        let decodedMP3 = try AVAudioFile(forReading: mp3URL)
        try expect(decodedMP3.fileFormat.sampleRate == 48_000 && decodedMP3.fileFormat.channelCount == 2, "real MP3 output layout")
        try expect((mp3["bytes"] as? Int ?? 0) > 72_000, "192 kbps MP3 nominal payload plus tag")
        print("Two-track mix with fades, 144,000-frame WAV and gapless-tagged MP3 renders passed.")

        let metadata = try assets.original(videoID)
        try FileManager.default.removeItem(at: metadata.url)
        try expect(!store.available(videoID), "missing-media status")
        do {
            try store.relink(videoID, using: store.stage(fixtures.appendingPathComponent("Door.wav"), scope: false))
            throw TapeCutHostFailure.unexpectedSuccess
        } catch TapeCutHostFailure.unexpectedSuccess {
            throw TapeCutError("Relink accepted a mismatched SHA-256.")
        } catch {}
        try store.relink(videoID, using: store.stage(sourceURL, scope: false))
        try expect(store.available(videoID), "matching source relink")
        try store.clearCacheForTest(assets)
        try expect(store.available(videoID), "cache clearing keeps originals")
        print("Missing original and SHA-256-verified relink passed.")
    }

    static func reopen(_ fixtures: URL, _ store: TapeCutStore, _ assets: TapeCutAssets,
                       _ exporter: TapeCutExport) async throws {
        let state = try store.loadState()
        let project = try TapeCutValue.object((state?["projects"] as? [TapeCutJSON])?.first)
        let snapshot = try TapeCutArrangement(project)
        try expect(snapshot.revision == 2 && snapshot.tracks.count == 2 && snapshot.clips.count == 2,
                   "new process sees durable library and arrangement")
        let wav = try TapeCutValue.object(exporter.job("host-loop-wav")["result"])
        try TapeCutWAV.validate(store.exportPath(TapeCutValue.string(wav["path"])), frames: 144_000)
        let mp3 = try TapeCutValue.object(exporter.job("host-selection-mp3")["result"])
        _ = try store.exportPath(TapeCutValue.string(mp3["path"]))
        let render = try await TapeCutRender.arrangement(snapshot, assets: assets)
        try offlinePlayback(render, window: 288_000..<432_000, first: 340_000)
        print("Fresh process restored library, exports and playable original media.")
    }

    static func request(_ project: TapeCutJSON, job: String, scope: String, start: Int,
                        end: Int, format: String, source: String? = nil) -> TapeCutJSON {
        var result: TapeCutJSON = ["project": project, "scope": scope, "start": start, "end": end,
                                    "jobId": job, "format": format, "kbps": 192, "name": job, "normalize": true]
        if let source { result["sourceId"] = source }
        return result
    }

    static func checkpoint(_ mode: String, _ store: TapeCutStore, _ assets: TapeCutAssets,
                           _ exporter: TapeCutExport) async throws {
        let state = try store.loadState()
        var project = try TapeCutValue.object((state?["projects"] as? [TapeCutJSON])?.first)
        let clips = project["clips"] as! [TapeCutJSON]
        let compressed = mode.hasSuffix("-aac")
        let firstSource = try TapeCutValue.identifier(clips[0]["sourceId"])
        var repeated: [TapeCutJSON] = []
        for index in 0..<12 {
            for (voice, clip) in clips.enumerated() {
                var instance = clip
                instance["id"] = "checkpoint-\(index)-\(voice)"
                instance["start"] = index * 144_000
                if !compressed { instance["sourceId"] = firstSource }
                repeated.append(instance)
            }
        }
        let end = 12 * 144_000
        project["clips"] = repeated
        project["loop"] = NSNull()
        let jobID = compressed ? "host-interrupted-aac-wav" : "host-interrupted-wav"
        let payload = request(project, job: jobID, scope: "project", start: 0, end: end, format: "wav")
        if !mode.hasPrefix("interrupt") {
            let checkpoint = try exporter.job(jobID)
            try expect(checkpoint["stage"] as? String == "Interrupted" &&
                       checkpoint["resumeAvailable"] as? Bool == true, "process has a recoverable checkpoint")
            if mode == "resume-corrupt" {
                let partial = store.exports.appendingPathComponent(jobID).appendingPathComponent(".audio.partial")
                let file = try FileHandle(forUpdating: partial)
                try file.seek(toOffset: 1000)
                let byte = try file.read(upToCount: 1)!.first!
                try file.seek(toOffset: 1000)
                try file.write(contentsOf: Data([byte ^ 0xff]))
                try file.synchronize()
                try file.close()
            }
        }
        let output = try await exporter.render(payload)
        let path = try store.exportPath(TapeCutValue.string(output["path"]))
        try TapeCutWAV.validate(path, frames: Int64(end))
        if !mode.hasPrefix("interrupt") {
            let render = try await TapeCutRender.arrangement(TapeCutArrangement(project), assets: assets)
            let reference = store.staging.appendingPathComponent("checkpoint-reference.wav")
            _ = try render.writeSharedReference(to: reference, window: 0..<Int64(end), normalize: true)
            let actual = try Data(contentsOf: path)
            let expected = try Data(contentsOf: reference)
            if compressed {
                let tolerance = actual.withUnsafeBytes { lhs -> Bool in
                    expected.withUnsafeBytes { rhs -> Bool in
                        guard lhs.count == rhs.count else { return false }
                        return stride(from: 44, to: lhs.count, by: 2).allSatisfy { index in
                            let l = Int16(bitPattern: UInt16(lhs[index]) | UInt16(lhs[index + 1]) << 8)
                            let r = Int16(bitPattern: UInt16(rhs[index]) | UInt16(rhs[index + 1]) << 8)
                            return abs(Int(l) - Int(r)) <= 1
                        }
                    }
                }
                try expect(tolerance, "AAC recovery stays within a PCM16 LSB")
            } else if actual != expected {
                if let first = zip(actual, expected).enumerated().first(where: { $0.element.0 != $0.element.1 }) {
                    print("First checkpoint PCM mismatch at file byte \(first.offset) (\(first.element.0) vs \(first.element.1)).")
                }
                throw TapeCutError("Host check failed: resumed checkpoint equals fresh shared writer")
            }
            try? FileManager.default.removeItem(at: reference)
            switch mode {
            case "resume-aac": print("Mixed AAC checkpoint matched the shared writer within one PCM16 LSB.")
            case "resume": print("SIGKILL PCM checkpoint resumed byte-for-byte.")
            default: print("Corrupted PCM prefix detected and rebuilt byte-for-byte.")
            }
        }
    }

    static func longSource(_ fixtures: URL, _ store: TapeCutStore, _ assets: TapeCutAssets) async throws {
        let url = fixtures.appendingPathComponent("One hour.m4a")
        let begin = ProcessInfo.processInfo.systemUptime
        let source = try await assets.importMedia(store.stage(url, scope: false), name: "One hour.m4a")
        let ready = ProcessInfo.processInfo.systemUptime - begin
        let id = try TapeCutValue.identifier(source["id"])
        let duration = try TapeCutValue.integer(source["frames"])
        try expect(duration == 172_800_000, "one-hour exact frame extent")
        try expect(source["peakState"] as? String == "preparing" && (source["peaks"] as? [Double]) == [] &&
                   (source["previewFrames"] as? Int64) == 480_000, "first preview delivered without full scan")
        let initial = try await TapeCutRender.selection(id, range: 0..<480_000, assets: assets)
        try offlinePlayback(initial, window: 0..<480_000, first: 144_000)
        let lateWindow = (duration - 480_000)..<(duration - 240_000)
        let lateStart = ProcessInfo.processInfo.systemUptime
        let late = try await TapeCutRender.selection(id, range: lateWindow, assets: assets)
        try offlinePlayback(late, window: lateWindow, first: lateWindow.lowerBound + 10_000)
        let seek = ProcessInfo.processInfo.systemUptime - lateStart

        let deadline = begin + 90
        while ProcessInfo.processInfo.systemUptime < deadline {
            let appearance = assets.metadata([id]).first
            if let failure = appearance?["peakError"] as? String { throw TapeCutError(failure) }
            if let overview = appearance?["peaks"] as? [Double], overview.count == 512 {
                let elapsed = ProcessInfo.processInfo.systemUptime - begin
                let disk = try store.usage()["cache"] as? Int64 ?? -1
                try expect(disk > 0 && disk <= 8 * 1_024 * 1_024, "paginated decoded disk usage")
                print(String(format: "One-hour AAC first range %.3fs, near-end seek %.3fs, full 512-peak overview %.3fs, cache %lld bytes.",
                             ready, seek, elapsed, disk))
                return
            }
            try await Task.sleep(for: .milliseconds(200))
        }
        throw TapeCutError("One-hour background analysis exceeded its host test window.")
    }

    static func garbageCollection(_ fixtures: URL, _ store: TapeCutStore, _ assets: TapeCutAssets) async throws {
        func media(_ name: String) async throws -> TapeCutJSON {
            try await assets.importMedia(store.stage(fixtures.appendingPathComponent(name), scope: false), name: name)
        }
        func library(_ id: String, sources: [TapeCutJSON]) -> TapeCutJSON {
            ["id": id, "sources": sources, "tracks": [TapeCutJSON](), "clips": [TapeCutJSON]()]
        }
        func state(_ project: TapeCutJSON) -> TapeCutJSON {
            ["version": 1, "projects": [project], "settings": ["background": false]]
        }
        let live = try await media("Door.wav")
        let duplicate = try await media("Door.wav")
        let previous = try await media("Station.wav")
        let jobSource = try await media("Door.m4a")
        let incoming = try await media("Door.mp3")
        let liveID = try TapeCutValue.identifier(live["id"])
        let duplicateID = try TapeCutValue.identifier(duplicate["id"])
        let previousID = try TapeCutValue.identifier(previous["id"])
        let jobID = try TapeCutValue.identifier(jobSource["id"])
        let incomingID = try TapeCutValue.identifier(incoming["id"])
        let original = try assets.original(liveID).url
        try expect(try assets.original(duplicateID).url == original, "shared immutable originals before quarantine")

        let saved = state(library("current", sources: [live]))
        try store.saveState(state(library("prior", sources: [previous])))
        try store.saveState(saved)
        let job = store.jobs.appendingPathComponent("pending-test.json")
        try store.writeObject(["phase": "Rendering", "request": ["project": library("captured", sources: [jobSource])]], to: job)
        let inbox = store.inbox.appendingPathComponent("incoming-test", isDirectory: true)
        try store.makeDirectory(inbox)
        try store.writeObject(["result": [incoming]], to: inbox.appendingPathComponent("request.json"))
        let abandoned = try store.stage(fixtures.appendingPathComponent("Corrupt.wav"), scope: false)
        let abandonedRoot = store.assetDirectory(abandoned.sha256)
        try store.makeDirectory(abandonedRoot)
        let abandonedOriginal = abandonedRoot.appendingPathComponent("original.wav")
        try store.replace(abandoned.url, abandonedOriginal)

        let now = Date()
        let day: Double = 86_400
        try store.reconcileOrphanedMedia(now: now)
        try store.reconcileOrphanedMedia(now: now.addingTimeInterval(day * 6))
        try expect(store.available(duplicateID), "seven-day orphan quarantine")
        try store.reconcileOrphanedMedia(now: now.addingTimeInterval(day * 8))
        try expect(!store.available(duplicateID) && store.available(liveID) &&
                   FileManager.default.fileExists(atPath: original.path), "expiry preserves a shared live original")
        try expect(!FileManager.default.fileExists(atPath: abandonedOriginal.path), "unregistered promoted blob reclaimed")
        try expect([previousID, jobID, incomingID].allSatisfy(store.available), "prior project, export and inbox pin originals")

        try store.saveState(saved)
        try FileManager.default.removeItem(at: job)
        try FileManager.default.removeItem(at: inbox)
        try store.reconcileOrphanedMedia(now: now.addingTimeInterval(day * 9))
        try expect([previousID, jobID, incomingID].allSatisfy(store.available), "released roots enter quarantine first")
        try store.reconcileOrphanedMedia(now: now.addingTimeInterval(day * 17))
        try expect([previousID, jobID, incomingID].allSatisfy { !store.available($0) } && store.available(liveID),
                   "released roots were reclaimed on a later launch")
        print("Seven-day GC quarantines unreachable owned files and preserves shared, prior, job and inbox references.")
    }

    static func offlinePlayback(_ render: TapeCutRender, window: Range<Int64>, first: Int64) throws {
        let count = Int(TAPECUT_BLOCK_FRAMES)
        let output = TapeCutOutput(position: first)
        var samples = [Float](repeating: 0, count: count * 2)
        try samples.withUnsafeMutableBufferPointer { buffer in
            try render.mix(window: window, start: first, frames: count, output: buffer.baseAddress!)
            try expect(output.pushFrames(buffer.baseAddress!, count: UInt(count), firstFrame: first),
                       "PCM enqueued in native AVAudioSourceNode ring")
        }
        output.markFinished()
        let pcm = try output.renderHostFrames(UInt(count))
        let difference = pcm.withUnsafeBytes { raw -> Float in
            let result = raw.bindMemory(to: Float.self)
            return zip(result, samples).map { abs($0 - min(1, max(-1, $1))) }.max() ?? 1
        }
        try expect(difference < 0.0001, "AVAudioEngine output equals shared render frames")
        try expect(output.position == first + Int64(count) && output.drained && !output.starved,
                   "native playhead at exact end of consumed frames")
        try expect(output.peak > 0.001, "native output contains audible samples")
        output.stop()
    }

    private enum TapeCutHostFailure: Error { case unexpectedSuccess }
}

private extension TapeCutStore {
    func clearCacheForTest(_ assets: TapeCutAssets) throws {
        try assets.clearCache()
        let result = try usage()
        try TapeCutHostCheck.expect((result["cache"] as? Int64) == 0, "regenerable cache clears")
    }
}
