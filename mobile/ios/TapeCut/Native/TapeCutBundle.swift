import Foundation
import UniformTypeIdentifiers

final class TapeCutBundle {
    private struct PortableAsset {
        let entry: TapeCutZipReader.Entry
        let sha: String
    }

    private let fs = FileManager.default
    private let store: TapeCutStore
    private let assets: TapeCutAssets

    init(store: TapeCutStore, assets: TapeCutAssets) {
        self.store = store
        self.assets = assets
    }

    func exportProject(_ project: TapeCutJSON) throws -> TapeCutJSON {
        let arrangement = try TapeCutArrangement(project, qualityLimits: false)
        let directory = store.exports.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try store.makeDirectory(directory)
        let name = TapeCutStore.exportName(try TapeCutValue.string(project["name"]), extension: "tapecut")
        let partial = directory.appendingPathComponent(".bundle.partial")
        let final = directory.appendingPathComponent(name)
        var complete = false
        defer { if !complete { try? fs.removeItem(at: directory) } }

        var references: [String: String] = [:]
        var portableSources: [TapeCutJSON] = []
        var portableAssets: [TapeCutJSON] = []
        var media: [(name: String, url: URL, sha: String, size: Int64)] = []
        var total: Int64 = 0
        for source in arrangement.sources {
            let sourceID = try TapeCutValue.identifier(source["id"])
            let original = try assets.original(sourceID)
            let sha = try Self.checksum(original.record["sha256"])
            let bytes = try TapeCutValue.integer(original.record["bytes"], limit: TapeCutStore.transferLimit)
            let frames = try TapeCutValue.integer(original.record["frames"])
            let channels = try TapeCutValue.integer(original.record["channels"], limit: 2)
            let stream = try TapeCutValue.integer(original.record["streamIndex"], limit: 255)
            let kind = original.record["kind"] as? String ?? "audio"
            let ext = TapeCutStore.safeExtension(original.url.pathExtension)
            let mime = UTType(filenameExtension: ext)?.preferredMIMEType
                ?? (kind == "video" ? "video/*" : "audio/*")
            let assetID: String
            if let earlier = references[sha] {
                assetID = earlier
            } else {
                assetID = UUID().uuidString.lowercased()
                references[sha] = assetID
                let path = "media/\(assetID).\(ext)"
                portableAssets.append(["id": assetID, "path": path, "sha256": sha, "bytes": bytes,
                                       "mimeType": mime])
                media.append((path, original.url, sha, bytes))
                total += bytes
                guard total < TapeCutStore.transferLimit else {
                    throw TapeCutError("This project exceeds the portable bundle size limit.")
                }
            }
            portableSources.append([
                "id": sourceID, "assetId": assetID, "name": try TapeCutValue.string(source["name"]),
                "durationFrames": frames, "channels": channels, "streamIndex": stream,
                "originalSampleRate": original.record["originalSampleRate"] ?? TapeCutDecoder.rate,
                "codec": original.record["codec"] ?? "unknown"
            ])
        }

        let tracks = try arrangement.tracks.map { track -> TapeCutJSON in
            return ["id": try TapeCutValue.identifier(track["id"]), "name": try TapeCutValue.string(track["name"]),
                    "color": try TapeCutValue.string(track["color"]), "gain": track["gain"]!,
                    "muted": track["mute"]!, "solo": track["solo"]!]
        }
        let clips = try zip(arrangement.clips, arrangement.compiledClips).map { raw, clip -> TapeCutJSON in
            return ["id": try TapeCutValue.identifier(raw["id"]), "name": try TapeCutValue.string(raw["name"]),
                    "sourceId": arrangement.sourceIDs[Int(clip.source)],
                    "trackId": try TapeCutValue.identifier(arrangement.tracks[Int(clip.track)]["id"]),
                    "startFrames": clip.timeline_start, "offsetFrames": clip.source_start,
                    "durationFrames": clip.frames, "gain": clip.gain,
                    "fadeInFrames": clip.fade_in, "fadeOutFrames": clip.fade_out]
        }
        let loop: Any = arrangement.loop.map { ["startFrames": $0.lowerBound, "endFrames": $0.upperBound] } ?? NSNull()
        let portable: TapeCutJSON = [
            "id": arrangement.id, "name": project["name"]!, "sampleRate": TapeCutDecoder.rate,
            "revision": arrangement.revision, "masterGain": arrangement.master,
            "sources": portableSources, "tracks": tracks, "clips": clips, "loop": loop,
        ]
        let manifest: TapeCutJSON = ["format": "tapecut-project", "formatVersion": 1, "rendererVersion": 1,
                                    "project": portable, "assets": portableAssets]
        let data = try JSONSerialization.data(withJSONObject: manifest, options: .sortedKeys)
        guard data.count <= TapeCutZipReader.manifestLimit else {
            throw TapeCutError("This project contains too much metadata to exchange.")
        }
        try store.ensureSpace(total + Int64(data.count) + 128 * 1_024, at: store.exports)
        let writer = try TapeCutZipWriter(url: partial)
        try writer.entry("manifest.json", manifest: data)
        for item in media { try writer.entry(item.name, source: item.url, bytes: item.size, expectedHash: item.sha) }
        try writer.finish()
        let bytes = try partial.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
        try store.replace(partial, final)
        complete = true
        return ["path": "\(directory.lastPathComponent)/\(name)", "name": name,
                "bytes": bytes, "revision": arrangement.revision]
    }

    func importProject(_ staged: TapeCutStagedFile) async throws -> TapeCutJSON {
        defer { try? fs.removeItem(at: staged.url) }
        let archive = try TapeCutZipReader(url: staged.url)
        let manifest = try archive.manifest()
        guard manifest["format"] as? String == "tapecut-project" else {
            throw TapeCutError("Choose a valid TapeCut project bundle.")
        }
        guard (try TapeCutValue.integer(manifest["formatVersion"])) == 1,
              (try TapeCutValue.integer(manifest["rendererVersion"])) == 1 else {
            throw TapeCutError("This project needs a different version of TapeCut. Its original bundle is unchanged.")
        }
        let project = try TapeCutValue.object(manifest["project"])
        guard (try TapeCutValue.integer(project["sampleRate"])) == Int64(TapeCutDecoder.rate) else {
            throw TapeCutError("This project uses an unsupported timeline sample rate.")
        }
        _ = try TapeCutValue.identifier(project["id"])
        let portableSources = try TapeCutValue.array(project["sources"], max: 252)
        let portableTracks = try TapeCutValue.array(project["tracks"], max: 128)
        let portableClips = try TapeCutValue.array(project["clips"], max: 4096)
        let portableAssets = try TapeCutValue.array(manifest["assets"], max: 252)
        let sourceIndex = try TapeCutValue.entries(portableSources)
        _ = try TapeCutValue.entries(portableTracks)
        _ = try TapeCutValue.entries(portableClips)
        _ = try TapeCutValue.entries(portableAssets)

        var byID: [String: PortableAsset] = [:]
        var expected: Set<String> = []
        for asset in portableAssets {
            let id = try TapeCutValue.identifier(asset["id"])
            let name = try TapeCutValue.string(asset["path"])
            let sha = try Self.checksum(asset["sha256"])
            let mime = try TapeCutValue.string(asset["mimeType"])
            let bytes = try TapeCutValue.integer(asset["bytes"], limit: TapeCutStore.transferLimit)
            guard name.hasPrefix("media/"), expected.insert(name).inserted,
                  let entry = archive.entries[name], entry.size == bytes, bytes > 0,
                  mime.utf8.count <= 128 else {
                throw TapeCutError("The project bundle is missing one of its original files.")
            }
            byID[id] = PortableAsset(entry: entry, sha: sha)
        }
        let archives = Set(archive.entries.keys.filter { $0.hasPrefix("media/") })
        guard archives == expected else {
            throw TapeCutError("The project bundle contains unlisted media.")
        }

        var sourceInfo: [(portableID: String, assetID: String, name: String, frames: Int64, channels: Int, stream: Int)] = []
        var temporarySources: [TapeCutJSON] = []
        var usedAssets: Set<String> = []
        for source in portableSources {
            let id = try TapeCutValue.identifier(source["id"])
            let assetID = try TapeCutValue.identifier(source["assetId"])
            let name = try TapeCutValue.string(source["name"])
            let duration = try TapeCutValue.integer(source["durationFrames"])
            let channels = try TapeCutValue.integer(source["channels"], limit: 2)
            let stream = try TapeCutValue.integer(source["streamIndex"], limit: 255)
            guard byID[assetID] != nil, duration > 0, channels > 0 else {
                throw TapeCutError("An imported audio source has an invalid extent or stream.")
            }
            usedAssets.insert(assetID)
            sourceInfo.append((id, assetID, name, duration, Int(channels), Int(stream)))
            temporarySources.append(["id": id, "name": name, "frames": duration, "channels": channels,
                                     "peaks": [Double]()])
        }
        guard usedAssets == Set(byID.keys) else { throw TapeCutError("The project manifest references unused originals.") }
        let tracks = try portableTracks.enumerated().map { index, track -> TapeCutJSON in
            let name = try TapeCutValue.string(track["name"])
            let color = Self.displayColor(try TapeCutValue.string(track["color"]), index: index)
            return ["id": try TapeCutValue.identifier(track["id"]), "name": name, "color": color,
                    "gain": try TapeCutValue.gain(track["gain"], max: 1.5),
                    "mute": try TapeCutValue.boolean(track["muted"]), "solo": try TapeCutValue.boolean(track["solo"])]
        }
        var clips = try portableClips.map { raw -> TapeCutJSON in
            let offset = try TapeCutValue.integer(raw["offsetFrames"])
            let duration = try TapeCutValue.integer(raw["durationFrames"])
            guard duration > 0, offset + duration <= TapeCutDecoder.sourceLimit else {
                throw TapeCutError("An imported clip has an invalid length.")
            }
            return [
                "id": try TapeCutValue.identifier(raw["id"]), "name": try TapeCutValue.string(raw["name"]),
                "sourceId": try TapeCutValue.identifier(raw["sourceId"]),
                "trackId": try TapeCutValue.identifier(raw["trackId"]),
                "start": try TapeCutValue.integer(raw["startFrames"]), "inFrame": offset, "outFrame": offset + duration,
                "gain": try TapeCutValue.gain(raw["gain"], max: 2),
                "fadeIn": try TapeCutValue.integer(raw["fadeInFrames"], limit: duration),
                "fadeOut": try TapeCutValue.integer(raw["fadeOutFrames"], limit: duration)
            ]
        }
        let loop: Any
        if let raw = project["loop"], !(raw is NSNull) {
            let value = try TapeCutValue.object(raw)
            let start = try TapeCutValue.integer(value["startFrames"])
            let end = try TapeCutValue.integer(value["endFrames"])
            guard end > start else { throw TapeCutError("The imported project has an invalid loop.") }
            loop = ["start": start, "end": end]
        } else {
            loop = NSNull()
        }

        var independent: TapeCutJSON = [
            "id": UUID().uuidString.lowercased(), "name": try TapeCutValue.string(project["name"]),
            "revision": try TapeCutValue.integer(project["revision"], limit: 9_007_199_254_740_991),
            "updatedAt": Int64(Date().timeIntervalSince1970 * 1000), "tracks": tracks, "clips": clips,
            "sources": temporarySources, "masterGain": try TapeCutValue.gain(project["masterGain"], max: 1.5),
            "loop": loop
        ]
        _ = try TapeCutArrangement(independent, qualityLimits: false)
        var added: [String] = []
        var validated = false
        defer { if !validated { store.rollBackNewAssetRecords(added) } }
        var sources: [TapeCutJSON] = []
        for source in sourceInfo {
            guard let asset = byID[source.assetID] else { throw TapeCutError("Project media is unavailable.") }
            try store.ensureSpace(asset.entry.size, at: store.staging)
            let ext = TapeCutStore.safeExtension((asset.entry.name as NSString).pathExtension)
            let path = store.staging.appendingPathComponent(UUID().uuidString).appendingPathExtension(ext)
            let file = try archive.media(asset.entry, hash: asset.sha, to: path)
            let imported = try await assets.importMedia(file, name: source.name, stream: source.stream,
                                                        expectedFrames: source.frames, expectedChannels: source.channels)
            added.append(try TapeCutValue.identifier(imported["id"]))
            sources.append(imported)
        }
        for index in clips.indices {
            let id = try TapeCutValue.identifier(clips[index]["sourceId"])
            guard let source = sourceIndex[id] else { throw TapeCutError("An imported clip has no audio source.") }
            clips[index]["sourceId"] = added[source]
        }
        independent["sources"] = sources
        independent["clips"] = clips
        validated = true
        return independent
    }

    private static func checksum(_ value: Any?) throws -> String {
        let digest = try TapeCutValue.string(value).lowercased()
        guard TapeCutStore.isSHA256(digest) else {
            throw TapeCutError("The bundle contains an invalid original media checksum.")
        }
        return digest
    }

    private static func displayColor(_ value: String, index: Int) -> String {
        if value.hasPrefix("#"), value.utf8.count == 7,
           value.dropFirst().utf8.allSatisfy({ (48...57).contains($0) || (65...70).contains($0) || (97...102).contains($0) }) {
            return value
        }
        let palette = ["#9775FF", "#22D4BD", "#F78CB4", "#54ADFF", "#78D66C", "#FC8778", "#D0A3EF", "#8EC9DC"]
        let named = ["violet": palette[0], "teal": palette[1], "pink": palette[2], "blue": palette[3],
                     "green": palette[4], "coral": palette[5]]
        return named[value.lowercased()] ?? palette[index % palette.count]
    }
}
