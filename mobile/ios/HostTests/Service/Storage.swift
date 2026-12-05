import Foundation

extension ServiceCheck {
    static func verifyStorage(_ project: TapeCutJSON, state: TapeCutJSON) async throws {
        func usage() async throws -> (originals:Int64,trash:Int64,exports:Int64) {
            let value = try TapeCutValue.object(try await call("storage"))
            return (try TapeCutValue.integer(value["originals"],limit:.max),
                    try TapeCutValue.integer(value["trash"],limit:.max),
                    try TapeCutValue.integer(value["exports"],limit:.max))
        }
        let before = try await usage()
        try check(before.originals > 0 && before.trash == 0, "Wrong initial storage categories")
        var trashed = project
        trashed["trashedAt"] = 2
        var saved = state
        saved["projects"] = [trashed]
        _ = try await call("save",["state":saved])
        let after = try await usage()
        try check(after.originals == 0 && after.trash == before.originals, "Trash double-counted or lost original media")
        var shared = project
        shared["id"] = "second-project"
        saved["projects"] = [shared,trashed]
        _ = try await call("save",["state":saved])
        let both = try await usage()
        try check(both.originals == before.originals && both.trash == 0, "A shared original counted twice")
        _ = try await call("save",["state":state])
        _ = try await call("clearCache")
        let cleared = try await usage()
        try check(cleared.originals == before.originals && cleared.exports == before.exports, "Cache clear changed durable assets")
        print("Storage categories count a shared original once. Trash, restore and cache clear preserved the export.")
    }
}
