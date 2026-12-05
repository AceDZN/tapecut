import Foundation
import SQLite3

/// A single writer commits project metadata, asset references and export/view state together.
/// A prior complete library remains available if a later record cannot be read.
final class TapeCutDatabase {
    private typealias JSON = [String: Any]
    private let db: OpaquePointer
    private let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    private static let parts = ["tracks", "sources", "clips"]

    struct Failure: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    init(directory: URL) throws {
        var connection: OpaquePointer?
        let url = directory.appendingPathComponent("projects.sqlite")
        let status = sqlite3_open_v2(url.path, &connection, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
        guard status == SQLITE_OK, let handle = connection else {
            if let connection { sqlite3_close(connection) }
            throw Failure(message: "Project storage could not be opened.")
        }
        db = handle
        sqlite3_busy_timeout(db, 5000)
        try exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;")
        try exec("""
            CREATE TABLE IF NOT EXISTS library (id INTEGER PRIMARY KEY CHECK(id=1), body BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, position INTEGER NOT NULL, body BLOB NOT NULL);
            CREATE TABLE IF NOT EXISTS members (
              project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
              kind TEXT NOT NULL CHECK(kind IN ('tracks','sources','clips')),
              id TEXT NOT NULL, position INTEGER NOT NULL, body BLOB NOT NULL,
              PRIMARY KEY(project,kind,id));
            CREATE INDEX IF NOT EXISTS member_order ON members(project,kind,position);
            CREATE TABLE IF NOT EXISTS previous_good (id INTEGER PRIMARY KEY CHECK(id=1), body BLOB NOT NULL);
            """)
    }

    deinit { sqlite3_close(db) }

    private func failure() -> Failure {
        Failure(message: "Project storage: " + String(cString: sqlite3_errmsg(db)))
    }
    private func exec(_ sql: String) throws {
        guard sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw failure() }
    }
    private enum Value { case text(String), blob(Data), integer(Int) }
    private func query(_ sql: String, _ values: [Value] = [], row: (OpaquePointer) throws -> Void = {_ in}) throws {
        var raw: OpaquePointer?
        guard sqlite3_prepare_v2(db, sql, -1, &raw, nil) == SQLITE_OK, let stmt = raw else { throw failure() }
        defer { sqlite3_finalize(stmt) }
        for (offset, value) in values.enumerated() {
            let index = Int32(offset+1)
            let status: Int32
            switch value {
            case .text(let text): status = sqlite3_bind_text(stmt,index,text,-1,transient)
            case .integer(let n): status = sqlite3_bind_int64(stmt,index,sqlite3_int64(n))
            case .blob(let data):
                status = data.withUnsafeBytes { sqlite3_bind_blob(stmt,index,$0.baseAddress,Int32($0.count),transient) }
            }
            guard status == SQLITE_OK else { throw failure() }
        }
        while true {
            switch sqlite3_step(stmt) {
            case SQLITE_DONE: return
            case SQLITE_ROW: try row(stmt)
            default: throw failure()
            }
        }
    }
    private func data(_ body: JSON) throws -> Data {
        try JSONSerialization.data(withJSONObject: body, options: [.sortedKeys])
    }
    private func object(_ stmt:OpaquePointer, _ column:Int32) throws -> JSON {
        let size = Int(sqlite3_column_bytes(stmt,column))
        guard size > 0, let ptr = sqlite3_column_blob(stmt,column),
              let obj = try JSONSerialization.jsonObject(with: Data(bytes:ptr,count:size)) as? JSON else {
            throw Failure(message:"Project storage contains an unreadable record.")
        }
        return obj
    }
    private func current() throws -> JSON? {
        var metadata: JSON?
        try query("SELECT body FROM library WHERE id=1") {metadata=try self.object($0,0)}
        guard var state=metadata else {return nil}
        var projects=[JSON]()
        try query("SELECT id,body FROM projects ORDER BY position") {row in
            let id=String(cString:sqlite3_column_text(row,0))
            var project=try self.object(row,1)
            for kind in Self.parts {project[kind]=[JSON]()}
            var groups=[String:[JSON]]()
            try self.query("SELECT kind,body FROM members WHERE project=? ORDER BY kind,position",[.text(id)]) {member in
                let kind=String(cString:sqlite3_column_text(member,0))
                groups[kind,default:[]].append(try self.object(member,1))
            }
            for (kind,items) in groups {project[kind]=items}
            projects.append(project)
        }
        state["projects"]=projects
        return state
    }

    func load() throws -> [String:Any]? {
        // One read transaction gives the reader a consistent snapshot across the tables.
        try exec("BEGIN")
        defer {try? exec("ROLLBACK")}
        do {return try current()}
        catch {
            let original=error
            if var previous=try previousGood(){previous["recoveredSave"]=true;return previous}
            throw original
        }
    }
    func previousGood() throws -> [String:Any]? {
        var previous:JSON?
        try query("SELECT body FROM previous_good WHERE id=1") {previous=try self.object($0,0)}
        return previous
    }

    func save(_ state:[String:Any]) throws {
        guard state["version"] as? Int == 1, let projects=state["projects"] as? [JSON],
              state["settings"] is JSON else {throw Failure(message:"Invalid project library.")}
        try exec("BEGIN IMMEDIATE")
        do {
            let previous = try? current()
            if let previous, state["recoveredSave"] as? Bool != true {
                try query("INSERT OR REPLACE INTO previous_good(id,body) VALUES(1,?)",[.blob(try data(previous))])
            }
            var meta=state
            meta.removeValue(forKey:"projects");meta.removeValue(forKey:"recoveredSave")
            try query("INSERT OR REPLACE INTO library(id,body) VALUES(1,?)",[.blob(try data(meta))])
            var existing=Set<String>()
            try query("SELECT id FROM projects"){existing.insert(String(cString:sqlite3_column_text($0,0)))}
            var ids=Set<String>()
            for (index,project) in projects.enumerated() {
                guard let id=project["id"] as? String, !id.isEmpty, ids.insert(id).inserted else {throw Failure(message:"Duplicate project ID.")}
                var body=project
                for kind in Self.parts {body.removeValue(forKey:kind)}
                try query("""
                    INSERT INTO projects(id,position,body) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET
                    position=excluded.position,body=excluded.body WHERE position<>excluded.position OR body<>excluded.body
                    """,[.text(id),.integer(index),.blob(try data(body))])
                for kind in Self.parts {
                    guard let members=project[kind] as? [JSON] else {throw Failure(message:"Invalid project members.")}
                    try replaceMembers(members,in:id,kind:kind)
                }
            }
            for id in existing.subtracting(ids) {try query("DELETE FROM projects WHERE id=?",[.text(id)])}
            try exec("COMMIT")
        }catch{try? exec("ROLLBACK");throw error}
    }

    private func replaceMembers(_ members:[JSON],in project:String,kind:String) throws {
        let scope:[Value]=[.text(project),.text(kind)]
        var existing=Set<String>()
        try query("SELECT id FROM members WHERE project=? AND kind=?",scope){existing.insert(String(cString:sqlite3_column_text($0,0)))}
        var ids=Set<String>()
        for (index,member) in members.enumerated(){
            guard let id=member["id"] as? String, !id.isEmpty, ids.insert(id).inserted else {throw Failure(message:"Duplicate "+kind+" identifier.")}
            try query("""
                INSERT INTO members(project,kind,id,position,body) VALUES(?,?,?,?,?) ON CONFLICT(project,kind,id) DO UPDATE SET
                position=excluded.position,body=excluded.body WHERE position<>excluded.position OR body<>excluded.body
                """,scope+[.text(id),.integer(index),.blob(try data(member))])
        }
        for id in existing.subtracting(ids) {try query("DELETE FROM members WHERE project=? AND kind=? AND id=?",scope+[.text(id)])}
    }
}
