import Foundation

// A real file presenter holds permission to read until the test releases it.
private final class DelayedFilePresenter: NSObject, NSFilePresenter {
    let presentedItemURL: URL?
    let presentedItemOperationQueue: OperationQueue
    let awaitingReader = DispatchSemaphore(value: 0)
    let releaseReader = DispatchSemaphore(value: 0)

    init(url: URL) {
        presentedItemURL = url
        presentedItemOperationQueue = OperationQueue()
        presentedItemOperationQueue.maxConcurrentOperationCount = 1
    }

    func relinquishPresentedItem(toReader reader: @escaping @Sendable ((@Sendable () -> Void)?) -> Void) {
        awaitingReader.signal()
        _ = releaseReader.wait(timeout: .now() + .seconds(8))
        reader(nil)
    }
}

extension TapeCutHostCheck {
    private static func waitForSignal(_ signal: DispatchSemaphore, seconds: Int) async -> Bool {
        await withCheckedContinuation { continuation in
            DispatchQueue.global().async {
                continuation.resume(returning: signal.wait(timeout: .now() + .seconds(seconds)) == .success)
            }
        }
    }

    static func providerCancellation(_ fixtures: URL, _ store: TapeCutStore) async throws {
        let source = fixtures.appendingPathComponent("Station.wav")
        let presenter = DelayedFilePresenter(url: source)
        NSFileCoordinator.addFilePresenter(presenter)
        let run = TapeCutImportRun()
        let token = run.install(["Station.wav"])[0]
        run.update(token, stage: "Waiting for provider")
        let finished = DispatchSemaphore(value: 0)
        let read = Task.detached {
            defer { finished.signal() }
            do {
                let copied = try await store.stageProviderFile(source, cancelled: { run.cancelled(token) },
                                                                onCancel: { run.onCancel(token, $0) },
                                                                progress: { _ in })
                try? FileManager.default.removeItem(at: copied.url)
                return false
            } catch {
                return error.localizedDescription == "Import cancelled."
            }
        }
        let providerIsWaiting = await waitForSignal(presenter.awaitingReader, seconds: 4)
        run.cancel(token)
        let finishedBeforeProviderReleased = await waitForSignal(finished, seconds: 2)
        presenter.releaseReader.signal()
        NSFileCoordinator.removeFilePresenter(presenter)
        let aborted = await read.value
        try expect(providerIsWaiting, "the real file presenter withheld access before cancellation")
        try expect(finishedBeforeProviderReleased && aborted, "cancelling while Files waits releases the requesting job")
        try expect(FileManager.default.contentsOfDirectory(atPath: store.staging.path).isEmpty,
                   "the cancelled coordinator left no staged file")

        let retry = run.install(["Station.wav"])[0]
        do {
            _ = try await store.stageProviderFile(source, cancelled: { run.cancelled(retry) },
                                                  onCancel: { run.onCancel(retry, $0) },
                                                  progress: { _ in run.cancel(retry) })
            throw TapeCutError("The cancelled child copy unexpectedly succeeded.")
        } catch {
            try expect(error.localizedDescription == "Import cancelled.", "copy cancellation reached the child stream")
        }
        try expect(FileManager.default.contentsOfDirectory(atPath: store.staging.path).isEmpty,
                   "the cancelled copy left no staged file")

        let ready = try await store.stageProviderFile(source, cancelled: { false },
                                                      onCancel: { _ in }, progress: { _ in })
        defer { try? FileManager.default.removeItem(at: ready.url) }
        try expect(Data(contentsOf: ready.url) == Data(contentsOf: source), "a later coordination copies the same file")
        print("Cancelled an outstanding Files read against a real macOS file presenter and cancelled a bounded copy without leftovers.")
    }
}
