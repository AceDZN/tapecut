import Foundation
#if os(iOS)
import UIKit

private final class TapeCutNativeContext {
    let store: TapeCutStore
    let assets: TapeCutAssets
    let exporter: TapeCutExport
    let bundle: TapeCutBundle
    let inbox: TapeCutInbox
    let waveforms: TapeCutWaveforms
    let imports = TapeCutImportJobs()
    private let inboxLock = NSLock()
    private var activeIncoming: String?

    init() throws {
        #if TAPECUT_HOST_CHECK
        if let path = ProcessInfo.processInfo.environment["TAPECUT_TEST_ROOT"] {
            let base = URL(fileURLWithPath: path, isDirectory: true)
            store = try TapeCutStore(root: base.appendingPathComponent("support", isDirectory: true),
                                     cache: base.appendingPathComponent("cache", isDirectory: true))
        } else {
            store = try TapeCutStore()
        }
        #else
        store = try TapeCutStore()
        #endif
        let assets = TapeCutAssets(store: store)
        self.assets = assets
        waveforms = TapeCutWaveforms(store: store, assets: assets)
        exporter = TapeCutExport(store: store, assets: assets)
        bundle = TapeCutBundle(store: store, assets: assets)
        inbox = TapeCutInbox(store: store)
        let repository = store
        DispatchQueue.global(qos: .utility).async { try? repository.reconcileOrphanedMedia() }
    }

    func beginIncoming(_ id: String) throws {
        inboxLock.lock()
        defer { inboxLock.unlock() }
        guard activeIncoming == nil else { throw TapeCutError("Finish the current incoming import first.") }
        activeIncoming = id
    }

    func endIncoming(_ id: String) {
        inboxLock.lock()
        if activeIncoming == id { activeIncoming = nil }
        inboxLock.unlock()
    }

    func dismissIncoming(_ id: String) throws {
        inboxLock.lock()
        defer { inboxLock.unlock() }
        guard activeIncoming != id else { throw TapeCutError("Wait for this item to finish importing.") }
        try inbox.dismiss(id)
    }
}

@MainActor
private final class TapeCutForeground {
    let documents = TapeCutDocuments()
    let transport: TapeCutTransport
    private let exporter: TapeCutExport
    private var exportTasks: [UUID: UIBackgroundTaskIdentifier] = [:]
    private var exportConditions: [NSObjectProtocol] = []

    init(context: TapeCutNativeContext) {
        transport = TapeCutTransport(assets: context.assets)
        exporter = context.exporter
        for name in [UIApplication.didEnterBackgroundNotification, ProcessInfo.thermalStateDidChangeNotification] {
            let observer = NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                Task { @MainActor [weak self] in
                    let thermal = ProcessInfo.processInfo.thermalState
                    if UIApplication.shared.applicationState == .background && (thermal == .serious || thermal == .critical) {
                        self?.exporter.interrupt()
                    }
                }
            }
            exportConditions.append(observer)
        }
    }

    func beginExport() -> UUID {
        let key = UUID()
        let identifier = UIApplication.shared.beginBackgroundTask(withName: "TapeCut export checkpoint") { [weak self] in
            Task { @MainActor [weak self] in
                self?.exporter.interrupt()
                self?.finishExport(key)
            }
        }
        if identifier != .invalid { exportTasks[key] = identifier }
        return key
    }

    func finishExport(_ key: UUID) {
        if let identifier = exportTasks.removeValue(forKey: key) {
            UIApplication.shared.endBackgroundTask(identifier)
        }
    }
}

@objc(TapeCutService)
final class TapeCutService: NSObject {
    private static let context = Result { try TapeCutNativeContext() }
    @MainActor private static var foreground: TapeCutForeground?

    @discardableResult
    @objc static func receiveOpenURL(_ url: URL) -> Bool {
        guard let dependencies = try? context.get() else { return false }
        return dependencies.inbox.receive(url)
    }

    @objc(executeAction:payloadJSON:completion:)
    func execute(action: String, payloadJSON: String,
                 completion: @escaping (String?, NSError?) -> Void) {
        Task {
            do {
                guard payloadJSON.utf8.count <= 32 * 1_024 * 1_024 else {
                    throw TapeCutError("This command contains too much project data.")
                }
                let object = try JSONSerialization.jsonObject(with: Data(payloadJSON.utf8))
                let payload = try TapeCutValue.object(object, "The native command is invalid.")
                let context = try Self.context.get()
                let result = try await perform(action, payload, context: context)
                let data = try JSONSerialization.data(withJSONObject: result, options: .fragmentsAllowed)
                guard let value = String(data: data, encoding: .utf8) else {
                    throw TapeCutError("TapeCut could not read the completed command.")
                }
                completion(value, nil)
            } catch {
                completion(nil, NSError(domain: "TapeCutNative", code: 1, userInfo: [
                    NSLocalizedDescriptionKey: error.localizedDescription
                ]))
            }
        }
    }

    @MainActor
    private static func ui(_ context: TapeCutNativeContext) -> TapeCutForeground {
        if let existing = foreground { return existing }
        let foreground = TapeCutForeground(context: context)
        self.foreground = foreground
        return foreground
    }

    private func perform(_ action: String, _ payload: TapeCutJSON, context: TapeCutNativeContext) async throws -> Any {
        switch action {
        case "capabilities":
            return ["mp3": true, "wav": true, "background": true, "backgroundExport": false,
                    "photoPicker": true, "relink": true, "bundle": true, "importJobs": true,
                    "waveformTiles": true, "sourceMetadata": true, "remoteProjectTransport": true]
        case "load":
            let state: Any = try context.store.loadState() ?? NSNull()
            return state
        case "loadPrevious":
            let state: Any = try context.store.loadPreviousState() ?? NSNull()
            return state
        case "save":
            try context.store.saveState(TapeCutValue.object(payload["state"]))
        case "storage":
            return try context.store.usage()
        case "waveformTiles":
            return try await context.waveforms.tiles(payload)
        case "cancelWaveformTiles":
            context.waveforms.cancel(payload)
        case "clearCache":
            try context.waveforms.clearCache()
            try context.assets.clearCache()
        case "demo":
            return try await context.assets.makeDemo()
        case "importMedia":
            return try await incomingSelection(payload, context: context)
        case "sourceStatus", "sourceMetadata":
            guard let ids = payload["sourceIds"] as? [String], ids.count <= 252,
                  ids.allSatisfy(TapeCutStore.isIdentifier) else {
                throw TapeCutError("The project source list is invalid.")
            }
            if action == "sourceMetadata" { return ["sources": context.assets.metadata(ids)] }
            return ["missing": ids.filter { !context.store.available($0) }]
        case "relink":
            let id = try TapeCutValue.identifier(payload["sourceId"])
            let documents = await Self.ui(context).documents
            guard let url = try await documents.chooseFiles(projectOnly: false, multiple: false)?.urls.first else {
                return false
            }
            try context.store.relink(id, using: context.store.stage(url))
            return true
        case "incoming":
            let current: Any = try context.inbox.first() ?? NSNull()
            return current
        case "dismissIncoming":
            try context.dismissIncoming(TapeCutValue.identifier(payload["token"]))
        case "importIncoming":
            let token = try TapeCutValue.identifier(payload["token"])
            try context.beginIncoming(token)
            defer { context.endIncoming(token) }
            if let receipt = try context.inbox.result(token) { return receipt }
            let item = try context.inbox.file(token)
            let result: Any
            if item.kind == "bundle" {
                result = try await context.bundle.importProject(item.file)
            } else {
                result = try await [context.assets.importMedia(item.file, name: item.name)]
            }
            try context.inbox.recordResult(result, token: token)
            return result
        case "exportBundle":
            return try context.bundle.exportProject(TapeCutValue.object(payload["project"]))
        case "importBundle":
            let documents = await Self.ui(context).documents
            guard let url = try await documents.chooseFiles(projectOnly: true)?.urls.first else { return NSNull() }
            return try await context.bundle.importProject(context.store.stage(url))
        case "play":
            try await Self.ui(context).transport.play(payload)
        case "audition":
            try await Self.ui(context).transport.audition(payload)
        case "stop":
            await Self.ui(context).transport.stop()
        case "transport":
            return await Self.ui(context).transport.state()
        case "updatePlan":
            try await Self.ui(context).transport.update(TapeCutValue.object(payload["project"]),
                                                         provisional: payload["provisional"] as? Bool ?? false)
        case "background":
            let enabled = try TapeCutValue.boolean(payload["enabled"])
            await Self.ui(context).transport.background(enabled)
        case "render":
            let ui = await Self.ui(context)
            let token = await ui.beginExport()
            do {
                let result = try await context.exporter.render(payload)
                await ui.finishExport(token)
                return result
            } catch {
                await ui.finishExport(token)
                throw error
            }
        case "job":
            let id = try TapeCutValue.identifier(payload["jobId"])
            if let importing = context.imports.current(id) { return importing.snapshot() }
            return try context.exporter.job(id)
        case "cancel":
            let id = try TapeCutValue.identifier(payload["jobId"])
            if let importing = context.imports.current(id) {
                let token = try payload["token"].map { try TapeCutValue.identifier($0) }
                importing.cancel(token)
            } else {
                try context.exporter.cancel(id)
            }
        case "share", "saveFile":
            let url = try context.store.exportPath(TapeCutValue.string(payload["path"]))
            let documents = await Self.ui(context).documents
            return try await action == "share" ? documents.shareFile(url) : documents.exportFile(url)
        default:
            throw TapeCutError("TapeCut does not support the requested native command.")
        }
        return NSNull()
    }

    private func incomingSelection(_ payload: TapeCutJSON, context: TapeCutNativeContext) async throws -> Any {
        let kind = try TapeCutValue.string(payload["kind"])
        guard kind == "files" || kind == "videos" else { throw TapeCutError("Choose Files or Videos.") }
        let maximum = try Int(TapeCutValue.integer(payload["maxSources"] ?? 252, limit: 252))
        guard maximum > 0 else { throw TapeCutError("This project already has 252 sources.") }
        let id = try TapeCutValue.identifier(payload["jobId"] ?? UUID().uuidString.lowercased())
        let run = try context.imports.begin(id)
        defer { run.finish() }
        let documents = await Self.ui(context).documents
        let selection = try await kind == "videos"
            ? documents.chooseVideos(maximum: maximum)
            : documents.chooseFiles(projectOnly: false, multiple: maximum > 1)
        guard let selection else { return NSNull() }
        guard selection.urls.count + selection.providers.count <= maximum else {
            throw TapeCutError("This project has room for \(maximum) more sources. Choose fewer files.")
        }
        let providers = selection.providers.enumerated().map { index, provider in
            (provider.suggestedName ?? "Video \(index + 1)", provider)
        }
        let names = selection.urls.map(\.lastPathComponent) + providers.map(\.0)
        let tokens = run.install(names)
        var results: [TapeCutJSON] = []
        var firstError: Error?
        for (index, token) in tokens.enumerated() {
            if run.cancelled(token) { run.update(token, stage: "Cancelled"); continue }
            let cancelled = { run.cancelled(token) }
            let copying = { (progress: Double) in run.update(token, stage: "Copying", progress: progress) }
            do {
                let picked: TapeCutSelectedFile
                if index < selection.urls.count {
                    run.update(token, stage: "Waiting for provider")
                    let url = selection.urls[index]
                    let file = try await context.store.stageProviderFile(url, cancelled: cancelled,
                                                                        onCancel: { run.onCancel(token, $0) },
                                                                        progress: copying)
                    picked = TapeCutSelectedFile(name: names[index], file: file)
                } else {
                    run.update(token, stage: "Waiting for provider")
                    let provider = providers[index - selection.urls.count].1
                    picked = try await TapeCutDocuments.stagePhoto(provider, into: context.store, cancelled: cancelled,
                                                                   progress: copying, providerProgress: {
                        let transfer = $0
                        run.onCancel(token) { transfer.cancel() }
                    })
                }
                run.update(token, stage: "Reading audio")
                let source = try await context.assets.importMedia(picked.file, name: picked.name, cancelled: cancelled,
                                                                  progress: {
                    run.update(token, stage: "Preparing preview", progress: $0)
                })
                results.append(source)
                run.update(token, stage: "Ready", progress: 1)
            } catch {
                if run.cancelled(token) { run.update(token, stage: "Cancelled") }
                else {
                    if firstError == nil { firstError = error }
                    run.update(token, stage: "Failed", error: error.localizedDescription)
                }
            }
        }
        if !results.isEmpty { return results }
        if let firstError { throw firstError }
        return NSNull()
    }
}
#endif
