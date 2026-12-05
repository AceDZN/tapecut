import Foundation

/// Runs the production Apple bundle, AVFoundation decoder and renderer on a Mac.
/// UIKit, the React Native bridge, and any iOS device behavior are outside this harness.
@main
struct AppleExchange {
    static func main() async {
        do {
            try await exchange()
        } catch {
            FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
            exit(1)
        }
    }

    private static func exchange() async throws {
        let arguments = CommandLine.arguments
        guard arguments.count == 3 else {
            throw TapeCutError("Usage: apple-exchange INPUT.tapecut OUTPUT_DIRECTORY")
        }
        let input = URL(fileURLWithPath: arguments[1])
        let output = URL(fileURLWithPath: arguments[2], isDirectory: true)
        let temporary = output.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
        let store = try TapeCutStore(
            root: temporary.appendingPathComponent("store", isDirectory: true),
            cache: temporary.appendingPathComponent("cache", isDirectory: true)
        )
        defer { try? FileManager.default.removeItem(at: temporary) }

        let assets = TapeCutAssets(store: store)
        let exchange = TapeCutBundle(store: store, assets: assets)
        let project = try await exchange.importProject(store.stage(input, scope: false))
        let bundle = try exchange.exportProject(project)
        let arrangement = try TapeCutArrangement(project)
        let exporter = TapeCutExport(store: store, assets: assets)
        let rendered = try await exporter.render([
            "project": project, "jobId": UUID().uuidString, "name": "Apple host",
            "scope": "project", "start": 0, "end": arrangement.extent,
            "format": "wav", "normalize": true,
        ])
        for (result, name) in [(bundle, "Apple host.tapecut"), (rendered, "Apple host.wav")] {
            let source = try store.exportPath(TapeCutValue.string(result["path"]))
            let destination = output.appendingPathComponent(name)
            try FileManager.default.copyItem(at: source, to: destination)
            print(destination.path)
        }
    }
}
