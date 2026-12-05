import Foundation
#if os(iOS)
import PhotosUI
import UIKit
import UniformTypeIdentifiers

struct TapeCutSelectedFile {
    let name: String
    let file: TapeCutStagedFile
}

struct TapeCutDocumentSelection {
    let urls: [URL]
    let providers: [NSItemProvider]
}

@MainActor
final class TapeCutDocuments: NSObject, UIDocumentPickerDelegate, PHPickerViewControllerDelegate,
                              UIAdaptivePresentationControllerDelegate {
    static let bundleType = UTType(exportedAs: "org.tapecut.project", conformingTo: .zip)
    private var picking: CheckedContinuation<TapeCutDocumentSelection?, any Error>?
    private var saving: CheckedContinuation<Bool, any Error>?

    func chooseFiles(projectOnly: Bool, multiple: Bool = true) async throws -> TapeCutDocumentSelection? {
        let allowed: [UTType] = projectOnly ? [Self.bundleType] : [.audio, .movie]
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: allowed, asCopy: false)
        picker.delegate = self
        picker.allowsMultipleSelection = !projectOnly && multiple
        return try await presentPicker(picker)
    }

    func chooseVideos(maximum: Int) async throws -> TapeCutDocumentSelection? {
        var selection = PHPickerConfiguration()
        selection.filter = .videos
        selection.selectionLimit = min(12, maximum)
        selection.preferredAssetRepresentationMode = .current
        let picker = PHPickerViewController(configuration: selection)
        picker.delegate = self
        return try await presentPicker(picker)
    }

    private func presentPicker(_ picker: UIViewController) async throws -> TapeCutDocumentSelection? {
        let presenter = try presentationController()
        return try await withCheckedThrowingContinuation { continuation in
            picking = continuation
            picker.presentationController?.delegate = self
            presenter.present(picker, animated: true)
            picker.presentationController?.delegate = self
        }
    }

    func exportFile(_ file: URL) async throws -> Bool {
        let presenter = try presentationController()
        let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
        picker.delegate = self
        return try await withCheckedThrowingContinuation { continuation in
            saving = continuation
            picker.presentationController?.delegate = self
            presenter.present(picker, animated: true)
            picker.presentationController?.delegate = self
        }
    }

    func shareFile(_ file: URL) async throws -> Bool {
        let presenter = try presentationController()
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        if let popover = sheet.popoverPresentationController {
            popover.sourceView = presenter.view
            popover.sourceRect = CGRect(x: presenter.view.bounds.midX, y: presenter.view.bounds.midY,
                                        width: 1, height: 1)
            popover.permittedArrowDirections = []
        }
        return try await withCheckedThrowingContinuation { continuation in
            sheet.completionWithItemsHandler = { _, completed, _, error in
                if let error {
                    continuation.resume(throwing: TapeCutError("The destination could not receive this file. \(error.localizedDescription)"))
                } else {
                    continuation.resume(returning: completed)
                }
            }
            presenter.present(sheet, animated: true)
        }
    }

    private func presentationController() throws -> UIViewController {
        guard picking == nil, saving == nil,
              let view = UIApplication.shared.connectedScenes
                .compactMap({ $0 as? UIWindowScene })
                .filter({ $0.activationState == .foregroundActive })
                .flatMap(\.windows)
                .first(where: \.isKeyWindow)?.rootViewController else {
            throw TapeCutError("Return to TapeCut before opening a system picker.")
        }
        var visible = view
        while let next = visible.presentedViewController, !next.isBeingDismissed { visible = next }
        guard !visible.isBeingPresented, !(visible is UIDocumentPickerViewController),
              !(visible is PHPickerViewController), !(visible is UIActivityViewController) else {
            throw TapeCutError("A system picker is already open.")
        }
        return visible
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let saving {
            self.saving = nil
            saving.resume(returning: !urls.isEmpty)
        } else if let picking {
            self.picking = nil
            picking.resume(returning: urls.isEmpty ? nil : TapeCutDocumentSelection(urls: urls, providers: []))
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        cancelPresentation()
    }

    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        cancelPresentation()
    }

    private func cancelPresentation() {
        let selection = picking
        picking = nil
        selection?.resume(returning: nil)
        let receipt = saving
        saving = nil
        receipt?.resume(returning: false)
    }

    func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
        let continuation = picking
        picking = nil
        picker.dismiss(animated: true) {
            continuation?.resume(returning: results.isEmpty ? nil : TapeCutDocumentSelection(
                urls: [], providers: results.map(\.itemProvider)))
        }
    }
}

extension TapeCutDocuments {
    nonisolated static func stagePhoto(_ provider: NSItemProvider,
                                       into store: TapeCutStore,
                                       cancelled: @escaping () -> Bool = { false },
                                       progress: @escaping (Double) -> Void = { _ in },
                                       providerProgress: @escaping (Progress) -> Void = { _ in }) async throws -> TapeCutSelectedFile {
        guard let identifier = provider.registeredTypeIdentifiers
            .first(where: { UTType($0)?.conforms(to: .movie) == true }) else {
            throw TapeCutError("Photos could not provide a video file for this item.")
        }
        let suggestedName = provider.suggestedName
        return try await withCheckedThrowingContinuation { continuation in
            // The item provider removes its temporary file when this handler returns.
            let transfer = provider.loadFileRepresentation(forTypeIdentifier: identifier) { url, error in
                do {
                    guard let url else {
                        throw TapeCutError("Photos could not load this video. \(error?.localizedDescription ?? "Try choosing it again.")")
                    }
                    let suggested = suggestedName ?? url.lastPathComponent
                    let name = (suggested as NSString).pathExtension.isEmpty
                        ? "\(suggested).\(url.pathExtension)" : suggested
                    let staged = try store.stage(url, scope: false, cancelled: cancelled, progress: progress)
                    continuation.resume(returning: TapeCutSelectedFile(name: name, file: staged))
                } catch {
                    continuation.resume(throwing: error)
                }
            }
            providerProgress(transfer)
        }
    }
}
#endif

final class TapeCutInbox {
    private let store: TapeCutStore
    private let fs = FileManager.default
    private let queue = DispatchQueue(label: "org.tapecut.inbox", qos: .userInitiated)
    private let lock = NSRecursiveLock()
    private var recent: (path: String, date: Date)?

    init(store: TapeCutStore) { self.store = store }

    @discardableResult
    func receive(_ url: URL) -> Bool {
        guard url.isFileURL else { return false }
        lock.lock()
        if let recent, recent.path == url.path, Date().timeIntervalSince(recent.date) < 2 {
            lock.unlock()
            return true
        }
        recent = (url.path, Date())
        lock.unlock()

        let access = url.startAccessingSecurityScopedResource()
        queue.async { [self] in
            defer { if access { url.stopAccessingSecurityScopedResource() } }
            let token = UUID().uuidString.lowercased()
            let directory = store.inbox.appendingPathComponent(token, isDirectory: true)
            let name = url.lastPathComponent
            let kind = url.pathExtension.lowercased() == "tapecut" ? "bundle" : "media"
            let manifest = directory.appendingPathComponent("request.json")
            do {
                try store.makeDirectory(directory)
                let staged = try store.stage(url)
                defer { try? fs.removeItem(at: staged.url) }
                let filename = "item." + TapeCutStore.safeExtension(url.pathExtension)
                try store.replace(staged.url, directory.appendingPathComponent(filename))
                try store.writeObject(["token": token, "name": name, "kind": kind, "filename": filename,
                                       "sha256": staged.sha256, "bytes": staged.bytes,
                                       "receivedAt": Date().timeIntervalSince1970], to: manifest)
            } catch {
                try? store.writeObject(["token": token, "name": name, "kind": kind,
                                        "error": "The original could not be copied. Open it again from Files.",
                                        "receivedAt": Date().timeIntervalSince1970], to: manifest)
            }
        }
        return true
    }

    func first() throws -> TapeCutJSON? {
        let entries = try fs.contentsOfDirectory(at: store.inbox, includingPropertiesForKeys: nil)
        return entries.compactMap { try? store.readObject($0.appendingPathComponent("request.json")) }
            .min { ($0["receivedAt"] as? Double ?? 0) < ($1["receivedAt"] as? Double ?? 0) }
            .map { record in record.filter { ["name", "kind", "token", "error"].contains($0.key) } }
    }

    func file(_ token: String) throws -> (name: String, kind: String, file: TapeCutStagedFile) {
        guard TapeCutStore.isIdentifier(token) else { throw TapeCutError("This incoming item is unavailable.") }
        let directory = store.inbox.appendingPathComponent(token, isDirectory: true)
        let manifest = try store.readObject(directory.appendingPathComponent("request.json"))
        if let problem = manifest["error"] as? String { throw TapeCutError(problem) }
        let filename = try TapeCutValue.identifier(manifest["filename"])
        let name = try TapeCutValue.string(manifest["name"])
        let kind = try TapeCutValue.string(manifest["kind"])
        let staged = try store.stage(directory.appendingPathComponent(filename), scope: false)
        guard staged.sha256 == manifest["sha256"] as? String else {
            try? fs.removeItem(at: staged.url)
            throw TapeCutError("The incoming file could not be verified. Open it again from Files.")
        }
        return (name, kind, staged)
    }

    func dismiss(_ token: String) throws {
        guard TapeCutStore.isIdentifier(token) else { throw TapeCutError("This incoming item is unavailable.") }
        let directory = store.inbox.appendingPathComponent(token, isDirectory: true)
        if fs.fileExists(atPath: directory.path) { try fs.removeItem(at: directory) }
    }

    func result(_ token: String) throws -> Any? {
        guard TapeCutStore.isIdentifier(token) else { throw TapeCutError("This incoming item is unavailable.") }
        let manifest = store.inbox.appendingPathComponent(token).appendingPathComponent("request.json")
        return try store.readObject(manifest)["result"]
    }

    func recordResult(_ result: Any, token: String) throws {
        guard TapeCutStore.isIdentifier(token) else { throw TapeCutError("This incoming item is unavailable.") }
        let manifest = store.inbox.appendingPathComponent(token).appendingPathComponent("request.json")
        var request = try store.readObject(manifest)
        request["result"] = result
        try store.writeObject(request, to: manifest)
    }
}
