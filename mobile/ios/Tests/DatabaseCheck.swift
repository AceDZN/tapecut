import Foundation

@main
struct DatabaseCheck {
    typealias JSON = [String: Any]
    static func require(_ value: Bool, _ description: String) throws {
        if !value { throw NSError(domain: "TapeCutDatabaseCheck",code:1,
                                  userInfo:[NSLocalizedDescriptionKey:description]) }
    }
    static func main() throws {
        let args=CommandLine.arguments
        guard args.count == 3 else { exit(2) }
        let directory=URL(fileURLWithPath:args[2])
        let db=try TapeCutDatabase(directory: directory)
        let source:JSON=["id":"station","frames":576000,"channels":2,"peaks":[0.1,0.35,0.2]]
        let track:JSON=["id":"voice","name":"Voice","mute":false,"solo":true,"gain":0.5]
        let clip:JSON=["id":"call","sourceId":"station","trackId":"voice","start":288000,"inFrame":144000,"outFrame":288000]
        var project:JSON=["id":"first","name":"First cut","revision":1,"tracks":[track],"sources":[source],"clips":[]]
        var state:JSON=["version":1,"settings":["background":false],"projects":[project],
                        "views":["first":["workspace":"Mix","playhead":288000]]]
        switch args[1] {
        case "write":
            try db.save(state)
            project["clips"]=[clip];project["revision"]=2;state["projects"]=[project]
            try db.save(state)
            // The harness only kills this child after this durable-save receipt.
            try Data("2".utf8).write(to:directory.appendingPathComponent("receipt"))
            RunLoop.current.run(until:Date().addingTimeInterval(30))
        case "read":
            guard let loaded=try db.load(), let projects=loaded["projects"] as? [JSON],
                  let restored=projects.first, let clips=restored["clips"] as? [JSON] else {exit(3)}
            try require(restored["revision"] as? Int == 2 && clips.count == 1,"Lost acknowledged edit")
            try require((clips[0] as NSDictionary).isEqual(to:clip),"Clip placement or range changed")
            let before=try db.previousGood()?["projects"] as? [JSON]
            try require(before?.first?["revision"] as? Int == 1,"Missing prior snapshot")
            project["tracks"]=[track,track];state["projects"]=[project]
            var failed=false
            do {try db.save(state)} catch {failed=true}
            try require(failed,"Duplicate track accepted")
            let after=try db.load()
            try require((loaded as NSDictionary).isEqual(to:after ?? [:]),"Transaction partially committed")
            print("Verified acknowledged revision 2 after SIGKILL, source [144000,288000), placement 288000, previous snapshot and failed-write rollback.")
        default:exit(2)
        }
    }
}
