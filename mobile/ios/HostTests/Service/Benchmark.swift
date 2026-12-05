import Foundation

extension ServiceCheck {
    private static func elapsed(_ start: UInt64) -> Double {
        Double(DispatchTime.now().uptimeNanoseconds - start) / 1_000_000_000
    }

    private static func fixtureProject(_ sources: [TapeCutJSON], tracks: Int, count: Int, seconds: Int, stress: Bool) throws -> TapeCutJSON {
        let rate = 48000
        let trackValues: [TapeCutJSON] = (0..<tracks).map { index in
            ["id":"track-\(index)", "name":"Track \(index + 1)", "color":"#9775FF",
             "gain":0.45, "mute":false, "solo":false]
        }
        var clips: [TapeCutJSON] = []
        let clipsPerTrack = count / tracks
        for index in 0..<count {
            let lane = index % tracks
            let slot = index / tracks
            let source = sources[lane % sources.count]
            let id = try TapeCutValue.identifier(source["id"])
            let frames = try TapeCutValue.integer(source["frames"])
            let slotStart = slot * seconds * rate / clipsPerTrack
            let slotEnd = (slot + 1) * seconds * rate / clipsPerTrack
            let length = min(slotEnd - slotStart, 6 * rate)
            // The final interval reaches the declared arrangement duration even in the sparse stress project.
            let start = slot == clipsPerTrack - 1 ? seconds * rate - length : slotStart
            let inFrame = (slot * rate / 2) % max(1, Int(frames) - length + 1)
            clips.append(["id":"clip-\(index)", "name":"Cut \(index + 1)", "trackId":"track-\(lane)",
                          "sourceId":id, "start":start, "inFrame":inFrame, "outFrame":inFrame + length,
                          "gain":1.0, "fadeIn":2400, "fadeOut":4800])
        }
        return ["id":stress ? "benchmark-stress":"benchmark-standard", "name":stress ? "Stress":"Standard",
                "revision":1,"masterGain":0.9,"updatedAt":1,"tracks":trackValues,"clips":clips,
                "sources":sources, "loop":["start":12 * rate,"end":24 * rate]]
    }

    private static func verifyCancellation(_ standard: TapeCutJSON) async throws {
        let job = "cancel-standard"
        let payload: TapeCutJSON = ["jobId":job, "name":job, "project":standard, "scope":"project",
                                    "format":"wav", "normalize":true, "kbps":192, "start":0, "end":60 * 48000]
        let rendering = Task { () throws -> Void in _ = try await call("render",payload) }
        var observed = false
        for _ in 0..<500 {
            if let snapshot = try? await call("job",["jobId":job]) as? TapeCutJSON,
               let stage = snapshot["stage"] as? String, ["Measuring","Rendering"].contains(stage) {
                observed = true
                break
            }
            try await Task.sleep(nanoseconds: 1_000_000)
        }
        try check(observed, "Cancellation test did not observe a running export")
        let start = DispatchTime.now().uptimeNanoseconds
        _ = try await call("cancel",["jobId":job])
        var cancelled = false
        do { try await rendering.value } catch { cancelled = error.localizedDescription.lowercased().contains("cancel") }
        try check(cancelled, "Cancelled render completed instead of acknowledging")
        let state = try TapeCutValue.object(try await call("job",["jobId":job]))
        try check(state["stage"] as? String == "Cancelled", "Cancelled job remained eligible for resume")
        let root = ProcessInfo.processInfo.environment["TAPECUT_TEST_ROOT"]!
        let folder = URL(fileURLWithPath:root).appendingPathComponent("support/Exports/" + job)
        let files = (try? FileManager.default.contentsOfDirectory(atPath:folder.path)) ?? []
        try check(files.isEmpty, "Cancelled render retained partial media")
        print(String(format:"Live export cancelled and released its partial files in %.3f s.", elapsed(start)))
    }

    static func benchmark(_ longFile: URL) async throws {
        try await verifyDurationLimit()
        let assets = try await call("demo") as? [TapeCutJSON] ?? []
        guard assets.count >= 2 else { throw TapeCutError("Demo source set incomplete") }
        let stereo = assets.filter { ($0["channels"] as? Int) == 2 }
        guard stereo.count >= 2 else { throw TapeCutError("Benchmark requires two real stereo sources") }
        let standard = try fixtureProject(Array(stereo.prefix(2)), tracks:4, count:40, seconds:60, stress:false)
        try await verifyCancellation(standard)
        for format in ["wav","mp3"] {
            let start = DispatchTime.now().uptimeNanoseconds
            let job = "standard-" + format
            let request: TapeCutJSON = ["project":standard,"scope":"project","start":0,"end":60 * 48000,
                                        "format":format,"kbps":192,"normalize":true,"name":job,"jobId":job]
            let result = try TapeCutValue.object(try await call("render",request))
            let size = try TapeCutValue.integer(result["bytes"])
            try check(format == "wav" ? size == 11_520_044 : size > 1_400_000, "Incomplete benchmark output")
            print(String(format:"Standard 4 tracks / 40 clips / 60 s, %@ inclusive of normalization: %.3f s, %lld bytes",format,elapsed(start),size))
        }
        try check(TapeCutService.receiveOpenURL(longFile), "Long incoming file not accepted")
        var token: String?
        for _ in 0..<400 where token == nil {
            token = (try await call("incoming") as? TapeCutJSON)?["token"] as? String
            if token == nil { try await Task.sleep(nanoseconds:50_000_000) }
        }
        guard let token, let long = (try await call("importIncoming",["token":token]) as? [TapeCutJSON])?.first,
              let frames = long["frames"] as? Int, frames == 3600*48000 else { throw TapeCutError("One-hour stress asset missing") }
        let stress = try fixtureProject([long,stereo[0]],tracks:8,count:128,seconds:600,stress:true)
        let frame = (600 - 4) * 48000
        let start = DispatchTime.now().uptimeNanoseconds
        _ = try await call("play",["project":stress,"fromFrame":frame,"loop":false])
        let prepared = elapsed(start)
        try await Task.sleep(nanoseconds:350_000_000)
        let status = try TapeCutValue.object(try await call("transport"))
        _ = try await call("stop")
        try check((status["frame"] as? Int ?? 0) > frame, "Stress transport stalled")
        let peaks = status["trackPeaks"] as? [String:Double] ?? [:]
        try check(peaks.count == 8 && peaks.values.contains(where:{$0 > 0}), "Missing native track meter samples")
        print(String(format:"Stress 8 tracks / 128 clips / 600 s with 1 h source: native last-slot play started in %.3f s. Read all eight meters.", prepared))
    }
}
