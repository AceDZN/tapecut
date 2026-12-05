import Foundation

@main
struct ServiceCheck {
    static let service = TapeCutService()

    static func call(_ action: String, _ payload: TapeCutJSON = [:]) async throws -> Any {
        let data = try JSONSerialization.data(withJSONObject: payload)
        let value: String = try await withCheckedThrowingContinuation { continuation in
            service.execute(action: action, payloadJSON: String(decoding: data, as: UTF8.self)) { json, error in
                if let error { continuation.resume(throwing: error) }
                else if let json { continuation.resume(returning: json) }
                else { continuation.resume(throwing: TapeCutError("No bridge response for " + action)) }
            }
        }
        return try JSONSerialization.jsonObject(with: Data(value.utf8), options: .fragmentsAllowed)
    }

    static func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw TapeCutError(message) }
    }

    static func main() async throws {
        setvbuf(stdout, nil, _IONBF, 0)
        let args = CommandLine.arguments
        guard args.count == 3, let root = ProcessInfo.processInfo.environment["TAPECUT_TEST_ROOT"] else {
            throw TapeCutError("Supply prepare/reopen, the portable fixture and an isolated test root.")
        }
        let support = URL(fileURLWithPath: root).appendingPathComponent("support")
        let exports = support.appendingPathComponent("Exports")
        let capabilities = try TapeCutValue.object(try await call("capabilities"))
        try check(capabilities["wav"] as? Bool == true && capabilities["mp3"] as? Bool == true, "Missing encoder")
        if args[1] == "benchmark" {
            try await benchmark(URL(fileURLWithPath:args[2]))
            return
        }
        if args[1] == "reopen" {
            let state = try TapeCutValue.object(try await call("load"))
            let project = try TapeCutValue.object((state["projects"] as? [TapeCutJSON])?.first)
            try check(project["name"] as? String == "Catalyst bridge check", "Project failed to reopen")
            try check(try await call("incoming") is NSNull, "Acknowledged inbox item reappeared")
            let ids = (project["sources"] as? [TapeCutJSON] ?? []).compactMap { $0["id"] as? String }
            let status = try TapeCutValue.object(try await call("sourceStatus", ["sourceIds": ids]))
            try check(!ids.isEmpty && (status["missing"] as? [String]) == [], "Reopened media missing")
            print("Fresh Catalyst process restored SQLite state and locally owned media.")
            return
        }
        try check(try await call("load") is NSNull, "Expected isolated, empty library")
        try check(TapeCutService.receiveOpenURL(URL(fileURLWithPath: args[2])), "File handoff failed")
        var request: TapeCutJSON?
        for _ in 0..<100 where request == nil {
            request = try await call("incoming") as? TapeCutJSON
            if request == nil { try await Task.sleep(nanoseconds: 50_000_000) }
        }
        let token = try TapeCutValue.identifier(request?["token"])
        var project = try TapeCutValue.object(try await call("importIncoming", ["token":token]))
        let duplicate = try TapeCutValue.object(try await call("importIncoming", ["token":token]))
        try check(project["id"] as? String == duplicate["id"] as? String, "Incoming import duplicated")
        project["name"] = "Catalyst bridge check"
        let state: TapeCutJSON = ["version":1,"projects":[project],"settings":["background":false],"views":[:],"consumedIncoming":[token]]
        _ = try await call("save", ["state":state])
        _ = try await call("dismissIncoming", ["token":token])
        let source = try TapeCutValue.object((project["sources"] as? [TapeCutJSON])?.first)
        let id = try TapeCutValue.identifier(source["id"])
        print("Real Open In, portable import, repeat delivery, save and acknowledgment passed.")
        let sourceInfo = try TapeCutValue.object(try await call("sourceMetadata", ["sourceIds":[id]]))
        try check((sourceInfo["sources"] as? [TapeCutJSON])?.count == 1, "Missing waveform metadata")
        let backedUp = try TapeCutValue.object(try await call("exportBundle", ["project":project]))
        let file = exports.appendingPathComponent(try TapeCutValue.string(backedUp["path"]))
        try check(FileManager.default.fileExists(atPath:file.path), "Missing portable file")
        print("Portable export: " + file.path)
        let range: TapeCutJSON = ["sourceId":id,"start":144000,"end":288000,"loop":false]
        _ = try await call("audition",range)
        try await Task.sleep(nanoseconds: 250_000_000)
        let playback = try TapeCutValue.object(try await call("transport"))
        try check((playback["frame"] as? Int ?? 0) > 144000, "Audition failed to advance")
        _ = try await call("stop")
        _ = try await call("play",["project":project,"fromFrame":288000,"loop":false])
        try await Task.sleep(nanoseconds: 250_000_000)
        let playing = try TapeCutValue.object(try await call("transport"))
        try check((playing["frame"] as? Int ?? 0) > 288000, "Arrangement failed to advance")
        _ = try await call("updatePlan",["project":project])
        _ = try await call("stop")
        print("Native AVAudioEngine audition, arrangement, playhead advance, plan swap and stop passed.")
        try await verifyLifecycle(project,range:range)
        let render: TapeCutJSON = ["project":project,"scope":"selection","sourceId":id,"start":144000,
                                   "end":288000,"format":"wav","kbps":192,"normalize":false,"name":"Exact cut","jobId":"service-cut"]
        let output = try TapeCutValue.object(try await call("render",render))
        let wave = exports.appendingPathComponent(try TapeCutValue.string(output["path"]))
        let data = try Data(contentsOf:wave)
        try check(data.count == 576044 && data.prefix(4) == Data("RIFF".utf8), "Incorrect WAV payload")
        print("Shared renderer through UIKit service returned 144000 stereo frames. " + wave.path)
        try await verifyStorage(project,state:state)
    }
}
