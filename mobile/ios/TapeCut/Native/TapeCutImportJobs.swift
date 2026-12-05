import Foundation

/// Progress and cancellation belong to one request. Asset installation itself
/// remains atomic, and a cancelled item never prevents later items in the batch.
final class TapeCutImportRun: @unchecked Sendable {
    private struct Item {
        let token: String
        let name: String
        var stage: String = "Queued"
        var progress: Double?
        var error: String?
        var cancelled = false
        var cancelTransfer: (() -> Void)?

        var json: TapeCutJSON {
            var result: TapeCutJSON = ["token": token, "name": name, "stage": stage]
            if let progress { result["progress"] = progress }
            if let error { result["error"] = error }
            return result
        }
    }

    private let lock = NSLock()
    private var items: [Item] = []
    private var stage = "Choosing files"
    private var allCancelled = false
    private var done = false

    func install(_ names: [String]) -> [String] {
        lock.lock()
        defer { lock.unlock() }
        items = names.map {
            Item(token: UUID().uuidString.lowercased(), name: $0, cancelled: allCancelled)
        }
        stage = "Importing"
        return items.map(\.token)
    }

    func update(_ token: String, stage: String, progress: Double? = nil, error: String? = nil) {
        lock.lock()
        defer { lock.unlock() }
        guard let index = items.firstIndex(where: { $0.token == token }) else { return }
        items[index].stage = stage
        items[index].progress = progress
        items[index].error = error
        if ["Reading audio", "Ready", "Failed", "Cancelled"].contains(stage) {
            items[index].cancelTransfer = nil
        }
    }

    func onCancel(_ token: String, _ handler: @escaping () -> Void) {
        lock.lock()
        let item = items.firstIndex { $0.token == token }
        if let index = item, !allCancelled, !items[index].cancelled {
            items[index].cancelTransfer = handler
            lock.unlock()
        } else {
            lock.unlock()
            handler()
        }
    }

    func cancel(_ token: String?) {
        lock.lock()
        if token == nil { allCancelled = true }
        var stopping: [() -> Void] = []
        for index in items.indices where token == nil || items[index].token == token {
            let stage = items[index].stage
            if ["Ready", "Failed", "Cancelled"].contains(stage) { continue }
            items[index].cancelled = true
            if stage == "Queued" { items[index].stage = "Cancelled" }
            if let handler = items[index].cancelTransfer { stopping.append(handler) }
            items[index].cancelTransfer = nil
        }
        lock.unlock()
        for handler in stopping { handler() }
    }

    func cancelled(_ token: String) -> Bool {
        lock.lock()
        defer { lock.unlock() }
        return allCancelled || items.first(where: { $0.token == token })?.cancelled == true
    }

    func finish() {
        lock.lock()
        defer { lock.unlock() }
        let hasReady = items.contains { $0.stage == "Ready" }
        let hasFailure = items.contains { $0.stage == "Failed" }
        stage = hasReady ? (hasFailure ? "Partial" : "Ready") : (hasFailure ? "Failed" : "Cancelled")
        done = true
    }

    var finished: Bool {
        lock.lock()
        defer { lock.unlock() }
        return done
    }

    func snapshot() -> TapeCutJSON {
        lock.lock()
        defer { lock.unlock() }
        return ["stage": stage, "items": items.map(\.json)]
    }
}

final class TapeCutImportJobs {
    private let lock = NSLock()
    private var runs: [String: TapeCutImportRun] = [:]
    private var ids: [String] = []

    func begin(_ id: String) throws -> TapeCutImportRun {
        lock.lock()
        defer { lock.unlock() }
        guard !runs.values.contains(where: { !$0.finished }) else {
            throw TapeCutError("Finish the current import first.")
        }
        guard runs[id] == nil else { throw TapeCutError("That import request has already been used.") }
        let run = TapeCutImportRun()
        runs[id] = run
        ids.append(id)
        while ids.count > 24 { runs.removeValue(forKey: ids.removeFirst()) }
        return run
    }

    func current(_ id: String) -> TapeCutImportRun? {
        lock.lock()
        defer { lock.unlock() }
        return runs[id]
    }
}
