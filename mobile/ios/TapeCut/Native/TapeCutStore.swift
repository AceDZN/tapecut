import CryptoKit
import Darwin
import Foundation

typealias TapeCutJSON = [String: Any]

struct TapeCutError: LocalizedError {
    let message: String
    init(_ message: String) { self.message = message }
    var errorDescription: String? { message }
}

struct TapeCutStagedFile {
    let url: URL
    let bytes: Int64
    let sha256: String
}

/// Roots are immutable. Repository writes and original promotion are serialized by lock.
final class TapeCutStore: @unchecked Sendable {
    static let transferLimit: Int64 = 4 * 1_024 * 1_024 * 1_024
    private static let reserve: Int64 = 24 * 1_024 * 1_024
    private static let providerQueue: OperationQueue = {
        let queue = OperationQueue()
        queue.name = "org.tapecut.document-provider"
        queue.qualityOfService = .userInitiated
        queue.maxConcurrentOperationCount = 2
        return queue
    }()
    private let lock = NSRecursiveLock()
    private let fs = FileManager.default
    private let database: TapeCutDatabase

    let root: URL
    let originals: URL
    let records: URL
    let cache: URL
    let exports: URL
    let jobs: URL
    let inbox: URL
    let staging: URL

    init(root: URL? = nil, cache: URL? = nil) throws {
        let support = try fs.url(for: .applicationSupportDirectory, in: .userDomainMask,
                                 appropriateFor: nil, create: true)
        let appCache = try fs.url(for: .cachesDirectory, in: .userDomainMask,
                                  appropriateFor: nil, create: true)
        self.root = root ?? support.appendingPathComponent("TapeCut", isDirectory: true)
        self.cache = cache ?? appCache.appendingPathComponent("TapeCut", isDirectory: true)
        originals = self.root.appendingPathComponent("Originals", isDirectory: true)
        records = self.root.appendingPathComponent("Assets", isDirectory: true)
        exports = self.root.appendingPathComponent("Exports", isDirectory: true)
        jobs = self.root.appendingPathComponent("Jobs", isDirectory: true)
        inbox = self.root.appendingPathComponent("Inbox", isDirectory: true)
        staging = self.root.appendingPathComponent("Staging", isDirectory: true)
        for folder in [self.root, originals, records, exports, jobs, inbox, staging, self.cache] {
            try Self.makeDirectory(folder)
        }
        database = try TapeCutDatabase(directory: self.root)
        removeExpiredStaging()
    }

    func makeDirectory(_ url: URL) throws {
        try Self.makeDirectory(url)
    }

    private static func makeDirectory(_ url: URL) throws {
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: true)
        #if os(iOS)
        try FileManager.default.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                                              ofItemAtPath: url.path)
        #endif
        var location = url
        var flags = URLResourceValues()
        flags.isExcludedFromBackup = true
        try location.setResourceValues(flags)
    }

    func loadState() throws -> TapeCutJSON? {
        try locked {
            if let saved = try database.load() { return saved }
            let current = root.appendingPathComponent("state.json")
            let previous = root.appendingPathComponent("state-previous.json")
            let exists = fs.fileExists(atPath: current.path)
            if exists, let object = try? readObject(current), validState(object) {
                if let recovery = try? readObject(previous), validState(recovery) {
                    try database.save(recovery)
                }
                try database.save(object)
                return object
            }
            if let recovery = try? readObject(previous), validState(recovery) {
                try database.save(recovery)
                var recovered = recovery
                recovered["recoveredSave"] = true
                return recovered
            }
            if exists || fs.fileExists(atPath: previous.path) {
                throw TapeCutError("Saved projects could not be read. The last saved files remain on this device.")
            }
            return nil
        }
    }

    func saveState(_ state: TapeCutJSON) throws {
        guard validState(state) else { throw TapeCutError("The project library could not be saved.") }
        try locked { try database.save(state) }
    }

    func loadPreviousState() throws -> TapeCutJSON? {
        try locked {
            let legacy = root.appendingPathComponent("state-previous.json")
            if var state = try database.previousGood() ?? (try? readObject(legacy)), validState(state) {
                state["recoveredSave"] = true
                return state
            }
            return nil
        }
    }

    private func validState(_ state: TapeCutJSON) -> Bool {
        (state["version"] as? Int) == 1 && state["projects"] is [TapeCutJSON] && state["settings"] is TapeCutJSON
    }

    func readObject(_ url: URL) throws -> TapeCutJSON {
        let attributes = try fs.attributesOfItem(atPath: url.path)
        guard let size = attributes[.size] as? NSNumber, size.uint64Value <= 32 * 1_024 * 1_024,
              let value = try JSONSerialization.jsonObject(with: Data(contentsOf: url)) as? TapeCutJSON else {
            throw TapeCutError("TapeCut could not read this saved file.")
        }
        return value
    }

    func writeObject(_ value: TapeCutJSON, to url: URL) throws {
        try writeAtomically(JSONSerialization.data(withJSONObject: value, options: .sortedKeys), to: url)
    }

    private func writeAtomically(_ data: Data, to url: URL) throws {
        let partial = url.deletingLastPathComponent().appendingPathComponent(".write-\(UUID().uuidString)")
        defer { try? fs.removeItem(at: partial) }
        try data.write(to: partial)
        #if os(iOS)
        try fs.setAttributes([.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication],
                             ofItemAtPath: partial.path)
        #endif
        try synchronize(partial)
        try replace(partial, url)
    }

    func synchronize(_ url: URL) throws {
        let handle = try FileHandle(forWritingTo: url)
        defer { try? handle.close() }
        try handle.synchronize()
    }

    func replace(_ partial: URL, _ final: URL) throws {
        guard Darwin.rename(partial.path, final.path) == 0 else {
            throw TapeCutError("The file could not be finalized. Check storage and try again.")
        }
        let directory = open(final.deletingLastPathComponent().path, O_RDONLY)
        if directory >= 0 {
            _ = fsync(directory)
            close(directory)
        }
    }

    func ensureSpace(_ bytes: Int64, at url: URL) throws {
        if let available = try url.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
            .volumeAvailableCapacityForImportantUsage,
           available < bytes + Self.reserve {
            throw TapeCutError("There is not enough storage. Free space and try again.")
        }
    }

    func stage(_ source: URL, scope: Bool = true, cancelled: () -> Bool = { false },
               progress: (Double) -> Void = { _ in }) throws -> TapeCutStagedFile {
        guard source.isFileURL else { throw TapeCutError("Choose a local audio or video file.") }
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        let access = scope && source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        let ext = Self.safeExtension(source.pathExtension)
        let temporary = staging.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        if scope {
            let result = try coordinatedRead(source) { accessible in
                try copyFile(accessible, to: temporary, cancelled: cancelled, progress: progress)
            }
            return result
        }
        return try copyFile(source, to: temporary, cancelled: cancelled, progress: progress)
    }

    /// Uses an asynchronous access intent so cancellation can reach an actual
    /// outstanding coordination request, including before its accessor runs.
    func stageProviderFile(_ source: URL, cancelled: @escaping () -> Bool,
                           onCancel: (@escaping () -> Void) -> Void,
                           progress: @escaping (Double) -> Void) async throws -> TapeCutStagedFile {
        guard source.isFileURL else { throw TapeCutError("Choose a local audio or video file.") }
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        let access = source.startAccessingSecurityScopedResource()
        defer { if access { source.stopAccessingSecurityScopedResource() } }
        let ext = Self.safeExtension(source.pathExtension)
        let temporary = staging.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
        var keep = false
        defer { if !keep { try? fs.removeItem(at: temporary) } }
        let file = try await withCheckedThrowingContinuation { (continuation: CheckedContinuation<TapeCutStagedFile, Error>) in
            let coordinator = NSFileCoordinator(filePresenter: nil)
            let intent = NSFileAccessIntent.readingIntent(with: source, options: .withoutChanges)
            coordinator.coordinate(with: [intent], queue: Self.providerQueue) { [self] error in
                // Coordinate the bounded copy itself, not just the URL lookup.
                do {
                    guard !cancelled() else { throw TapeCutError("Import cancelled.") }
                    if let error { throw error }
                    let file = try copyFile(intent.url, to: temporary, cancelled: cancelled, progress: progress)
                    continuation.resume(returning: file)
                } catch {
                    continuation.resume(throwing: error)
                }
            }
            onCancel { coordinator.cancel() }
        }
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        keep = true
        return file
    }

    private func coordinatedRead<T>(_ source: URL, _ read: (URL) throws -> T) throws -> T {
        var error: NSError?
        var outcome: Result<T, Error>?
        NSFileCoordinator(filePresenter: nil).coordinate(readingItemAt: source, options: .withoutChanges,
                                                         error: &error) { url in
            outcome = Result { try read(url) }
        }
        if let error { throw error }
        guard let outcome else { throw TapeCutError("The file provider could not open this item.") }
        return try outcome.get()
    }

    private func copyFile(_ source: URL, to destination: URL, cancelled: () -> Bool,
                          progress: (Double) -> Void) throws -> TapeCutStagedFile {
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        let properties = try source.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard properties.isRegularFile == true else { throw TapeCutError("Choose a regular file.") }
        if let size = properties.fileSize {
            guard size > 0, size <= Self.transferLimit else {
                throw TapeCutError("Choose a nonempty file smaller than 4 GB.")
            }
            try ensureSpace(Int64(size), at: staging)
        }
        let input = try FileHandle(forReadingFrom: source)
        defer { try? input.close() }
        guard fs.createFile(atPath: destination.path, contents: nil) else {
            throw TapeCutError("Could not create space for this import.")
        }
        var success = false
        defer { if !success { try? fs.removeItem(at: destination) } }
        let output = try FileHandle(forWritingTo: destination)
        defer { try? output.close() }
        var hash = SHA256()
        var size: Int64 = 0
        while !cancelled() {
            guard let chunk = try input.read(upToCount: 1_048_576), !chunk.isEmpty else { break }
            if size % (16 * 1_048_576) == 0 { try ensureSpace(Int64(chunk.count), at: staging) }
            size += Int64(chunk.count)
            guard size <= Self.transferLimit else { throw TapeCutError("This file is larger than 4 GB.") }
            hash.update(data: chunk)
            try output.write(contentsOf: chunk)
            if let total = properties.fileSize, total > 0 { progress(min(1, Double(size) / Double(total))) }
        }
        guard !cancelled() else { throw TapeCutError("Import cancelled.") }
        guard size > 0 else { throw TapeCutError("This file is empty.") }
        try output.synchronize()
        success = true
        return TapeCutStagedFile(url: destination, bytes: size,
                                 sha256: hash.finalize().map { String(format: "%02x", Int($0)) }.joined())
    }

    func assetDirectory(_ sha256: String) -> URL {
        originals.appendingPathComponent(sha256, isDirectory: true)
    }

    func originalPath(_ relative: String) throws -> URL {
        let components = relative.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard components.count == 2, Self.isIdentifier(components[0]), Self.isIdentifier(components[1]),
              components[0] != ".", components[0] != "..", components[1] != ".", components[1] != ".." else {
            throw TapeCutError("This project's original media path is invalid.")
        }
        let url = originals.appendingPathComponent(relative)
        guard fs.fileExists(atPath: url.path) else { throw TapeCutError("Original media is missing. Import it again.") }
        return url
    }

    func assetRecord(_ id: String) throws -> TapeCutJSON {
        guard Self.isIdentifier(id) else { throw TapeCutError("This project has an invalid source ID.") }
        let url = records.appendingPathComponent(id).appendingPathExtension("json")
        guard fs.fileExists(atPath: url.path) else { throw TapeCutError("Original media is missing. Import it again.") }
        return try readObject(url)
    }

    func updateAsset(_ id: String, values: TapeCutJSON) throws {
        try locked {
            var record = try assetRecord(id)
            record.merge(values) { _, newer in newer }
            try writeObject(record, to: records.appendingPathComponent(id).appendingPathExtension("json"))
        }
    }

    func available(_ id: String) -> Bool {
        guard let record = try? assetRecord(id), let relative = record["original"] as? String,
              let expected = record["bytes"] as? Int64, let url = try? originalPath(relative),
              let actual = try? url.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey]),
              actual.isRegularFile == true, let size = actual.fileSize else { return false }
        return Int64(size) == expected
    }

    func relink(_ id: String, using staged: TapeCutStagedFile) throws {
        defer { try? fs.removeItem(at: staged.url) }
        try locked {
            let record = try assetRecord(id)
            guard let sha = record["sha256"] as? String,
                  let path = record["original"] as? String,
                  let bytes = record["bytes"] as? Int64,
                  sha == staged.sha256, bytes == staged.bytes else {
                throw TapeCutError("Choose the exact original file. The selected file has different contents.")
            }
            guard path.hasPrefix("\(sha)/original."),
                  Self.isIdentifier(sha), Self.isIdentifier((path as NSString).lastPathComponent),
                  path.split(separator: "/").count == 2 else {
                throw TapeCutError("This project's original media record is invalid.")
            }
            try makeDirectory(assetDirectory(sha))
            try replace(staged.url, originals.appendingPathComponent(path))
        }
    }

    func saveAsset(_ record: TapeCutJSON, id: String, staged: TapeCutStagedFile,
                   originalRelative: String) throws {
        guard Self.isIdentifier(id) else { throw TapeCutError("This project has an invalid source ID.") }
        try locked {
            try makeDirectory(assetDirectory(staged.sha256))
            let destination = originals.appendingPathComponent(originalRelative)
            if !fs.fileExists(atPath: destination.path) { try replace(staged.url, destination) }
            try writeObject(record, to: records.appendingPathComponent(id).appendingPathExtension("json"))
        }
    }

    /// Roll back only newly created records from an unsuccessful bundle import.
    /// A blob is removed only while all persisted asset records are visible to this lock.
    func rollBackNewAssetRecords(_ ids: [String]) {
        locked {
            var candidates: Set<String> = []
            for id in ids where Self.isIdentifier(id) {
                let record = records.appendingPathComponent(id).appendingPathExtension("json")
                if let object = try? readObject(record), let relative = object["original"] as? String {
                    candidates.insert(relative)
                    try? fs.removeItem(at: record)
                }
            }
            guard !candidates.isEmpty,
                  let entries = try? fs.contentsOfDirectory(at: records, includingPropertiesForKeys: nil) else { return }
            for entry in entries where entry.pathExtension == "json" {
                // If a record is unreadable, keep every potentially reachable original.
                guard let object = try? readObject(entry), let relative = object["original"] as? String else { return }
                candidates.remove(relative)
            }
            for relative in candidates {
                if let url = try? originalPath(relative) { try? fs.removeItem(at: url) }
            }
        }
    }

    /// Runs at a cold launch, when no live undo stack can pin an old asset.
    /// Both SQLite snapshots and persisted native jobs/incoming receipts are
    /// roots. A newly unreachable asset is quarantined until a later launch.
    func reconcileOrphanedMedia(now: Date = Date()) throws {
        try locked {
            let ledger = root.appendingPathComponent("orphan-quarantine.json")
            let stored = try? readObject(ledger)
            let time = now.timeIntervalSince1970
            if let previousScan = stored?["scannedAt"] as? Double, time >= previousScan,
               time - previousScan < 86_400 { return }
            let standby = stored?["assets"] as? [String: Double] ?? [:]
            let dormantBlobs = stored?["blobs"] as? [String: Double] ?? [:]
            let cutoff = time - 7 * 86_400
            var reachable: Set<String> = []

            func includeSources(_ items: Any?) throws {
                guard let sources = items as? [TapeCutJSON] else {
                    throw TapeCutError("Could not verify all project media. Originals were retained.")
                }
                for source in sources {
                    guard let id = source["id"] as? String, Self.isIdentifier(id) else {
                        throw TapeCutError("Could not verify all project media. Originals were retained.")
                    }
                    reachable.insert(id)
                }
            }
            func includeProject(_ item: Any?) throws {
                guard let project = item as? TapeCutJSON else {
                    throw TapeCutError("Could not verify all project media. Originals were retained.")
                }
                try includeSources(project["sources"])
            }
            for library in [try loadState(), try loadPreviousState()].compactMap({ $0 }) {
                guard let projects = library["projects"] as? [TapeCutJSON] else { return }
                for project in projects { try includeProject(project) }
                if let pending = library["pendingExport"] as? TapeCutJSON { try includeProject(pending["project"]) }
            }
            for file in try fs.contentsOfDirectory(at: jobs, includingPropertiesForKeys: nil)
                where file.pathExtension == "json" {
                let job = try readObject(file)
                if let phase = job["phase"] as? String, phase != "Ready", phase != "Cancelled" {
                    guard let request = job["request"] as? TapeCutJSON else { return }
                    try includeProject(request["project"])
                }
            }
            for item in try fs.contentsOfDirectory(at: inbox, includingPropertiesForKeys: nil) {
                let url = item.appendingPathComponent("request.json")
                guard fs.fileExists(atPath: url.path) else { continue }
                let request = try readObject(url)
                if let result = request["result"] {
                    if result is [TapeCutJSON] { try includeSources(result) }
                    else { try includeProject(result) }
                }
            }

            var recordsByID: [String: (file: URL, original: String)] = [:]
            for url in try fs.contentsOfDirectory(at: records, includingPropertiesForKeys: nil) where url.pathExtension == "json" {
                let id = url.deletingPathExtension().lastPathComponent
                let record = try readObject(url)
                guard Self.isIdentifier(id), id == record["id"] as? String,
                      let hash = record["sha256"] as? String, Self.isSHA256(hash),
                      let relative = record["original"] as? String, relative.hasPrefix("\(hash)/original."),
                      relative.split(separator: "/").count == 2 else { return }
                recordsByID[id] = (url, relative)
            }

            var next: [String: Double] = [:]
            var retainedBlobs: Set<String> = []
            var expiredRecords: [(URL, String)] = []
            for (id, entry) in recordsByID {
                if reachable.contains(id) {
                    retainedBlobs.insert(entry.original)
                } else {
                    let orphaned = min(time, standby[id] ?? time)
                    if orphaned <= cutoff {
                        expiredRecords.append((entry.file, entry.original))
                    } else {
                        next[id] = orphaned
                        retainedBlobs.insert(entry.original)
                    }
                }
            }
            var expiredPaths: Set<String> = []
            for (file, relative) in expiredRecords {
                do { try fs.removeItem(at: file); expiredPaths.insert(relative) }
                catch { retainedBlobs.insert(relative) }
            }
            var nextBlobs: [String: Double] = [:]
            let rootPath = originals.resolvingSymlinksInPath().path + "/"
            let keys: Set<URLResourceKey> = [.isSymbolicLinkKey, .isDirectoryKey, .isRegularFileKey]
            for folder in try fs.contentsOfDirectory(at: originals, includingPropertiesForKeys: Array(keys))
                where Self.isSHA256(folder.lastPathComponent) {
                let folderFlags = try folder.resourceValues(forKeys: keys)
                guard folderFlags.isSymbolicLink != true, folderFlags.isDirectory == true else { continue }
                let children = try fs.contentsOfDirectory(at: folder, includingPropertiesForKeys: Array(keys))
                for file in children where Self.isIdentifier(file.lastPathComponent) && file.lastPathComponent.hasPrefix("original.") {
                    let relative = "\(folder.lastPathComponent)/\(file.lastPathComponent)"
                    let flags = try file.resourceValues(forKeys: keys)
                    guard !retainedBlobs.contains(relative), flags.isRegularFile == true, flags.isSymbolicLink != true,
                          file.resolvingSymlinksInPath().path.hasPrefix(rootPath) else { continue }
                    let orphaned = expiredPaths.contains(relative) ? cutoff : min(time, dormantBlobs[relative] ?? time)
                    if orphaned <= cutoff {
                        do { try fs.removeItem(at: file) }
                        catch { nextBlobs[relative] = orphaned }
                    } else {
                        nextBlobs[relative] = orphaned
                    }
                }
                if (try? fs.contentsOfDirectory(atPath: folder.path).isEmpty) == true { try? fs.removeItem(at: folder) }
            }
            try writeObject(["scannedAt": time, "assets": next, "blobs": nextBlobs], to: ledger)
        }
    }

    func verifyOriginal(_ id: String, cancelled: () -> Bool) throws -> String {
        let record = try assetRecord(id)
        guard let relative = record["original"] as? String, let sha = record["sha256"] as? String,
              let size = record["bytes"] as? Int64, size > 0, size <= Self.transferLimit else {
            throw TapeCutError("An original media record could not be verified. Relink the original file.")
        }
        let input = try FileHandle(forReadingFrom: originalPath(relative))
        defer { try? input.close() }
        guard try input.seekToEnd() == UInt64(size) else {
            throw TapeCutError("An original's size changed. Relink the exact original file.")
        }
        try input.seek(toOffset: 0)
        var hash = SHA256()
        var remaining = size
        while remaining > 0 && !cancelled() {
            let count = Int(min(remaining, 1_048_576))
            guard let data = try input.read(upToCount: count), data.count == count else {
                throw TapeCutError("An original could not be read. Relink the exact original file.")
            }
            hash.update(data: data)
            remaining -= Int64(count)
        }
        guard !cancelled() else { throw TapeCutError("Export paused while verifying original media.") }
        guard hash.finalize().map({ String(format: "%02x", Int($0)) }).joined() == sha else {
            throw TapeCutError("An original's contents changed. Relink the exact original file.")
        }
        return sha
    }

    func exportPath(_ raw: String) throws -> URL {
        var parts = raw.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        if raw.hasPrefix("/"), parts.count >= 5,
           parts[parts.count - 4] == "TapeCut", parts[parts.count - 3] == "Exports" {
            // Migrate handles saved before the application container moved.
            parts = Array(parts.suffix(2))
        }
        guard parts.count == 2, Self.isIdentifier(parts[0]),
              !parts[1].hasPrefix("."), !parts[1].contains("\\"),
              parts[1].utf8.count <= 240,
              !parts[1].unicodeScalars.contains(where: CharacterSet.controlCharacters.contains) else {
            throw TapeCutError("Finish an export before sharing it.")
        }
        let candidate = exports.appendingPathComponent(parts[0], isDirectory: true).appendingPathComponent(parts[1])
        let url = candidate.standardizedFileURL.resolvingSymlinksInPath()
        let parent = exports.standardizedFileURL.resolvingSymlinksInPath().path + "/"
        guard url.path.hasPrefix(parent),
              ["wav", "mp3", "tapecut"].contains(candidate.pathExtension.lowercased()),
              (try? url.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile) == true else {
            throw TapeCutError("This export is unavailable. Render it again.")
        }
        return url
    }

    func usage() throws -> TapeCutJSON {
        let state = try loadState()
        let projects = state?["projects"] as? [TapeCutJSON] ?? []
        var activeMedia: Set<String> = []
        var trashMedia: Set<String> = []
        let legacyTrash = state?["trash"] as? [TapeCutJSON] ?? []
        let entries = projects.map { ($0, $0["trashedAt"] is NSNumber) } + legacyTrash.map { ($0, true) }
        for (project, trashed) in entries {
            for source in project["sources"] as? [TapeCutJSON] ?? [] {
                guard let id = source["id"] as? String, let record = try? assetRecord(id),
                      let path = record["original"] as? String else { continue }
                if trashed { trashMedia.insert(path) } else { activeMedia.insert(path) }
            }
        }
        // A blob shared by two projects belongs to one storage category, independent
        // of how many logical source records reference it.
        let allOriginals = bytelength(originals)
        let onlyInTrash = trashMedia.subtracting(activeMedia).reduce(Int64(0)) { total, path in
            guard let file = try? originalPath(path) else { return total }
            return total + allocatedBytes(file)
        }
        let rendered = bytelength(exports)
        let metadata = max(0, bytelength(root) - allOriginals - rendered)
        let trashed = min(onlyInTrash, allOriginals)
        return ["originals": allOriginals - trashed, "cache": bytelength(cache),
                "projects": metadata, "exports": rendered, "trash": trashed]
    }

    private func allocatedBytes(_ url: URL) -> Int64 {
        guard let values = try? url.resourceValues(forKeys: [.isRegularFileKey, .totalFileAllocatedSizeKey]),
              values.isRegularFile == true else { return 0 }
        return Int64(values.totalFileAllocatedSize ?? 0)
    }

    func bytelength(_ root: URL) -> Int64 {
        let keys: [URLResourceKey] = [.isRegularFileKey, .totalFileAllocatedSizeKey]
        guard let entries = fs.enumerator(at: root, includingPropertiesForKeys: keys) else { return 0 }
        var bytes: Int64 = 0
        for case let file as URL in entries { bytes += allocatedBytes(file) }
        return bytes
    }

    static func isIdentifier(_ value: String) -> Bool {
        !value.isEmpty && value.utf8.count <= 96 &&
            value.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) ||
                (97...122).contains($0) || [45, 95, 46].contains($0) } &&
            !value.hasPrefix(".")
    }

    static func isSHA256(_ value: String) -> Bool {
        value.utf8.count == 64 && value.utf8.allSatisfy { (48...57).contains($0) || (97...102).contains($0) }
    }

    static func safeExtension(_ value: String) -> String {
        let ext = value.lowercased()
        guard ext.count <= 10, ext.utf8.allSatisfy({ (48...57).contains($0) || (97...122).contains($0) }),
              !ext.isEmpty else { return "bin" }
        return ext
    }

    static func exportName(_ value: String, extension ext: String) -> String {
        let leaf = value.components(separatedBy: CharacterSet(charactersIn: "/:\\").union(.controlCharacters))
            .joined(separator: "-")
        let withoutExt = leaf.lowercased().hasSuffix(".\(ext)") ? String(leaf.dropLast(ext.count + 1)) : leaf
        let trim = CharacterSet(charactersIn: ". ").union(.whitespacesAndNewlines)
        var stem = ""
        var bytes = 0
        for character in withoutExt.trimmingCharacters(in: trim).prefix(80) {
            let length = String(character).utf8.count
            if bytes + length > 200 { break }
            stem.append(character)
            bytes += length
        }
        stem = stem.trimmingCharacters(in: trim)
        return "\(stem.isEmpty ? "TapeCut" : stem).\(ext)"
    }

    private func removeExpiredStaging() {
        let cutoff = Date().addingTimeInterval(-86_400)
        let entries = (try? fs.contentsOfDirectory(at: staging, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        for item in entries {
            if let time = try? item.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate,
               time < cutoff {
                try? fs.removeItem(at: item)
            }
        }
    }

    private func locked<T>(_ block: () throws -> T) rethrows -> T {
        lock.lock()
        defer { lock.unlock() }
        return try block()
    }
}
