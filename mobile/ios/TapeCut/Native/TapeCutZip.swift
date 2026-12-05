import CryptoKit
import Foundation
import zlib

/// Portable TapeCut v1 accepts stored and raw-deflate ZIP records. All paths
/// are validated and callers extract into app-generated names, never a ZIP path.
final class TapeCutZipReader {
    struct Entry {
        let name: String
        let method: UInt16
        let crc: UInt32
        let compressed: Int64
        let size: Int64
        let offset: UInt64
        let flags: UInt16
    }

    static let manifestLimit = 2 * 1_024 * 1_024
    private static let entryLimit = 256
    private static let readSize = 256 * 1_024
    private let file: FileHandle
    private let directoryOffset: UInt64
    let entries: [String: Entry]

    init(url: URL) throws {
        file = try FileHandle(forReadingFrom: url)
        let length = try file.seekToEnd()
        guard length >= 22, length <= UInt64(TapeCutStore.transferLimit) else {
            throw TapeCutError("Choose a TapeCut project file smaller than 4 GB.")
        }
        let tail = try Self.read(file, UInt64(max(Int64(0), Int64(length) - 65_557)),
                                 count: Int(min(length, 65_557)))
        var eocd: Int?
        for offset in stride(from: tail.count - 22, through: 0, by: -1)
            where tail.u32(offset) == 0x0605_4b50 &&
            offset + 22 + Int(tail.u16(offset + 20)) == tail.count {
            eocd = offset
            break
        }
        guard let eocd, tail.u16(eocd + 4) == 0, tail.u16(eocd + 6) == 0,
              tail.u16(eocd + 8) == tail.u16(eocd + 10) else {
            throw TapeCutError("The TapeCut archive index could not be read.")
        }
        let count = Int(tail.u16(eocd + 10))
        let centralSize = Int(tail.u32(eocd + 12))
        let centralStart = UInt64(tail.u32(eocd + 16))
        let end = length - UInt64(tail.count) + UInt64(eocd)
        directoryOffset = centralStart
        guard (1...Self.entryLimit).contains(count), centralSize >= 46 * count, centralSize <= 1_024 * 1_024,
              centralStart >= 30, centralStart + UInt64(centralSize) == end else {
            throw TapeCutError("This project has an unsupported or oversized archive index.")
        }
        let central = try Self.read(file, centralStart, count: centralSize)
        var index: [String: Entry] = [:]
        var ranges: [Range<UInt64>] = []
        var size: Int64 = 0
        var cursor = 0
        for _ in 0..<count {
            guard cursor + 46 <= central.count, central.u32(cursor) == 0x0201_4b50 else {
                throw TapeCutError("The TapeCut archive index is damaged.")
            }
            let version = central.u16(cursor + 6)
            let flags = central.u16(cursor + 8)
            let method = central.u16(cursor + 10)
            let expectedCRC = central.u32(cursor + 16)
            let compressed = Int64(central.u32(cursor + 20))
            let uncompressed = Int64(central.u32(cursor + 24))
            let nameLength = Int(central.u16(cursor + 28))
            let extra = Int(central.u16(cursor + 30))
            let comment = Int(central.u16(cursor + 32))
            let disk = central.u16(cursor + 34)
            let external = central.u32(cursor + 38)
            let local = UInt64(central.u32(cursor + 42))
            let stop = cursor + 46 + nameLength + extra + comment
            let mode = (external >> 16) & 0xf000
            guard version <= 20, flags & ~UInt16(0x080e) == 0, disk == 0,
                  method == 8 || (method == 0 && compressed == uncompressed && flags & 6 == 0),
                  mode == 0 || mode == 0x8000, external & 0x10 == 0,
                  nameLength > 0, nameLength <= 128, stop <= central.count,
                  local + 30 + UInt64(compressed) <= centralStart,
                  let name = String(data: central.subdata(in: cursor + 46..<cursor + 46 + nameLength),
                                    encoding: .utf8),
                  Self.validPath(name), index[name] == nil else {
                throw TapeCutError("The project archive contains an unsupported or unsafe file.")
            }
            size += uncompressed
            guard size <= TapeCutStore.transferLimit else {
                throw TapeCutError("The unpacked project exceeds TapeCut's 4 GB limit.")
            }
            let entry = Entry(name: name, method: method, crc: expectedCRC,
                              compressed: compressed, size: uncompressed, offset: local, flags: flags)
            let dataOffset = try Self.localDataOffset(file, entry: entry, directory: centralStart)
            var afterData = dataOffset + UInt64(compressed)
            if flags & 8 != 0 {
                guard afterData + 12 <= centralStart else { throw TapeCutError("A project archive entry is incomplete.") }
                let prefix = try Self.read(file, afterData, count: 4).u32(0)
                let candidates = prefix == 0x0807_4b50 ? [afterData + 4, afterData] : [afterData]
                var resolved: UInt64?
                for candidate in candidates where candidate + 12 <= centralStart {
                    let descriptor = try Self.read(file, candidate, count: 12)
                    if descriptor.u32(0) == expectedCRC,
                       Int64(descriptor.u32(4)) == compressed, Int64(descriptor.u32(8)) == uncompressed {
                        resolved = candidate + 12
                        break
                    }
                }
                guard let resolved else {
                    throw TapeCutError("A project archive entry header does not match its data.")
                }
                afterData = resolved
            }
            ranges.append(local..<afterData)
            index[name] = entry
            cursor = stop
        }
        var payloadEnd: UInt64 = 0
        for entry in ranges.sorted(by: { $0.lowerBound < $1.lowerBound }) {
            guard entry.lowerBound == payloadEnd else {
                throw TapeCutError("The project archive has overlapping or unlisted files.")
            }
            payloadEnd = entry.upperBound
        }
        guard cursor == central.count, payloadEnd == centralStart,
              let manifest = index["manifest.json"], (1...Int64(Self.manifestLimit)).contains(manifest.size) else {
            throw TapeCutError("The project archive is missing a valid manifest.")
        }
        entries = index
    }

    deinit { try? file.close() }

    static func validPath(_ name: String) -> Bool {
        if name == "manifest.json" { return true }
        let components = name.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        return components.count == 2 && ["media", "previews"].contains(components[0]) &&
            TapeCutStore.isIdentifier(components[1])
    }

    private static func localDataOffset(_ file: FileHandle, entry: Entry, directory: UInt64) throws -> UInt64 {
        let local = try read(file, entry.offset, count: 30)
        let nameLength = Int(local.u16(26))
        let after = entry.offset + 30 + UInt64(nameLength) + UInt64(local.u16(28))
        guard local.u32(0) == 0x0403_4b50, local.u16(6) == entry.flags,
              local.u16(8) == entry.method, nameLength == entry.name.utf8.count,
              after + UInt64(entry.compressed) <= directory,
              try read(file, entry.offset + 30, count: nameLength) == Data(entry.name.utf8) else {
            throw TapeCutError("A project archive entry has an invalid header.")
        }
        if entry.flags & 8 == 0 {
            guard local.u32(14) == entry.crc, Int64(local.u32(18)) == entry.compressed,
                  Int64(local.u32(22)) == entry.size else {
                throw TapeCutError("A project archive entry header does not match its data.")
            }
        }
        return after
    }

    private static func read(_ source: FileHandle, _ offset: UInt64, count: Int) throws -> Data {
        try source.seek(toOffset: offset)
        return try readCurrent(source, count: count)
    }

    private static func readCurrent(_ source: FileHandle, count: Int) throws -> Data {
        guard let data = try source.read(upToCount: count), data.count == count else {
            throw TapeCutError("The TapeCut archive is incomplete.")
        }
        return data
    }

    func manifest() throws -> TapeCutJSON {
        guard let entry = entries["manifest.json"] else {
            throw TapeCutError("The project archive is missing its manifest.")
        }
        var data = Data(capacity: Int(entry.size))
        try extract(entry) { data.append(contentsOf: $0) }
        return try TapeCutValue.object(JSONSerialization.jsonObject(with: data), "The project manifest is invalid.")
    }

    func media(_ entry: Entry, hash expected: String, to url: URL) throws -> TapeCutStagedFile {
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw TapeCutError("Could not stage the project media. Check storage.")
        }
        var success = false
        defer { if !success { try? FileManager.default.removeItem(at: url) } }
        let output = try FileHandle(forWritingTo: url)
        defer { try? output.close() }
        var hash = SHA256()
        try extract(entry) { bytes in
            let data = Data(bytes)
            hash.update(data: data)
            try output.write(contentsOf: data)
        }
        let actual = hash.finalize().map { String(format: "%02x", Int($0)) }.joined()
        guard actual == expected else { throw TapeCutError("An original's checksum did not match the project manifest.") }
        try output.synchronize()
        success = true
        return TapeCutStagedFile(url: url, bytes: entry.size, sha256: actual)
    }

    private func extract(_ entry: Entry, write: (UnsafeRawBufferPointer) throws -> Void) throws {
        let offset = try Self.localDataOffset(file, entry: entry, directory: directoryOffset)
        try file.seek(toOffset: offset)
        var remaining = entry.compressed
        var crc: uLong = 0
        var produced: Int64 = 0
        func consume(_ bytes: UnsafeRawBufferPointer) throws {
            let count = bytes.count
            guard count > 0 else { return }
            produced += Int64(count)
            guard produced <= entry.size else { throw TapeCutError("A project archive entry expanded past its declared size.") }
            crc = crc32(crc, bytes.bindMemory(to: UInt8.self).baseAddress, uInt(count))
            try write(bytes)
        }

        if entry.method == 0 {
            while remaining > 0 {
                let bytes = try Self.readCurrent(file, count: Int(min(Int64(Self.readSize), remaining)))
                remaining -= Int64(bytes.count)
                try bytes.withUnsafeBytes(consume)
            }
        } else {
            var stream = z_stream()
            guard inflateInit2_(&stream, -15, zlibVersion(), Int32(MemoryLayout<z_stream>.size)) == Z_OK else {
                throw TapeCutError("The project archive could not be unpacked.")
            }
            defer { inflateEnd(&stream) }
            var output = [UInt8](repeating: 0, count: Self.readSize)
            var status: Int32 = Z_OK
            while remaining > 0 && status != Z_STREAM_END {
                var input = try Self.readCurrent(file, count: Int(min(Int64(Self.readSize), remaining)))
                remaining -= Int64(input.count)
                try input.withUnsafeMutableBytes { incoming in
                    let raw = incoming.bindMemory(to: UInt8.self)
                    stream.next_in = raw.baseAddress
                    stream.avail_in = uInt(raw.count)
                    while (stream.avail_in > 0 || stream.avail_out == 0) && status != Z_STREAM_END {
                        try output.withUnsafeMutableBufferPointer { outgoing in
                            stream.next_out = outgoing.baseAddress
                            stream.avail_out = uInt(outgoing.count)
                            status = inflate(&stream, Z_NO_FLUSH)
                            if status == Z_BUF_ERROR, stream.avail_in == 0 {
                                status = Z_OK
                                return
                            }
                            guard status == Z_OK || status == Z_STREAM_END else {
                                throw TapeCutError("A compressed project file is damaged.")
                            }
                            let count = outgoing.count - Int(stream.avail_out)
                            try consume(UnsafeRawBufferPointer(start: outgoing.baseAddress, count: count))
                        }
                    }
                    if status == Z_STREAM_END && stream.avail_in != 0 {
                        throw TapeCutError("A compressed project file has unexpected data.")
                    }
                }
            }
            guard remaining == 0, status == Z_STREAM_END else {
                throw TapeCutError("A compressed project file is incomplete.")
            }
        }
        guard produced == entry.size, UInt32(truncatingIfNeeded: crc) == entry.crc else {
            throw TapeCutError("A project archive file failed its checksum.")
        }
    }
}

final class TapeCutZipWriter {
    private let target: FileHandle
    private var entries: [Data] = []
    private var names: Set<String> = []

    init(url: URL) throws {
        guard FileManager.default.createFile(atPath: url.path, contents: nil) else {
            throw TapeCutError("Could not create the project bundle. Check storage.")
        }
        target = try FileHandle(forUpdating: url)
    }

    deinit { try? target.close() }

    func entry(_ name: String, manifest: Data) throws {
        try add(name, size: Int64(manifest.count)) { write in try manifest.withUnsafeBytes(write) }
    }

    func entry(_ name: String, source: URL, bytes: Int64, expectedHash: String) throws {
        var hash = SHA256()
        let input = try FileHandle(forReadingFrom: source)
        defer { try? input.close() }
        try add(name, size: bytes) { write in
            var counted: Int64 = 0
            while let data = try input.read(upToCount: 256 * 1_024), !data.isEmpty {
                counted += Int64(data.count)
                guard counted <= bytes else { throw TapeCutError("An original changed size during project export.") }
                hash.update(data: data)
                try data.withUnsafeBytes(write)
            }
            let actual = hash.finalize().map { String(format: "%02x", Int($0)) }.joined()
            guard actual == expectedHash else { throw TapeCutError("An original failed validation during project export.") }
        }
    }

    private func add(_ name: String, size: Int64,
                     feed: ((UnsafeRawBufferPointer) throws -> Void) throws -> Void) throws {
        let start = try target.offset()
        guard TapeCutZipReader.validPath(name), names.insert(name).inserted, names.count <= 256,
              size > 0, size <= Int64(UInt32.max), start + UInt64(size) + 200 <= UInt64(UInt32.max) else {
            throw TapeCutError("This project exceeds the portable bundle size limit.")
        }
        let filename = Data(name.utf8)
        var header = Data()
        header.appendLE(UInt32(0x0403_4b50))
        header.appendLE(UInt16(20)) // version required
        header.appendLE(UInt16(0x0800)) // UTF-8
        header.appendLE(UInt16(0)) // stored
        header.appendLE(UInt16(0)) // DOS time
        header.appendLE(UInt16(33)) // 1980-01-01
        header.appendLE(UInt32(0)) // repaired CRC
        header.appendLE(UInt32(size))
        header.appendLE(UInt32(size))
        header.appendLE(UInt16(filename.count))
        header.appendLE(UInt16(0))
        header.append(filename)
        try target.write(contentsOf: header)
        var checksum: uLong = 0
        var remaining = size
        try feed { bytes in
            remaining -= Int64(bytes.count)
            guard remaining >= 0 else { throw TapeCutError("The project media size changed during export.") }
            checksum = crc32(checksum, bytes.bindMemory(to: UInt8.self).baseAddress, uInt(bytes.count))
            try target.write(contentsOf: Data(bytes))
        }
        guard remaining == 0 else { throw TapeCutError("The project media changed during export.") }
        let end = try target.offset()
        var crc = Data()
        crc.appendLE(UInt32(truncatingIfNeeded: checksum))
        try target.seek(toOffset: start + 14)
        try target.write(contentsOf: crc)
        try target.seek(toOffset: end)

        var central = Data()
        central.appendLE(UInt32(0x0201_4b50))
        central.appendLE(UInt16(20))
        central.append(header.subdata(in: 4..<14))
        central.append(crc)
        central.append(header.subdata(in: 18..<30))
        central.append(contentsOf: Data(repeating: 0, count: 10)) // comment, disk and attributes
        central.appendLE(UInt32(start))
        central.append(filename)
        entries.append(central)
    }

    func finish() throws {
        let start = try target.offset()
        let centralSize = entries.reduce(0) { $0 + $1.count }
        guard start + UInt64(centralSize + 22) <= UInt64(UInt32.max), !entries.isEmpty else {
            throw TapeCutError("This project exceeds the portable bundle size limit.")
        }
        for central in entries { try target.write(contentsOf: central) }
        var end = Data()
        end.appendLE(UInt32(0x0605_4b50))
        end.appendLE(UInt32(0))
        end.appendLE(UInt16(entries.count))
        end.appendLE(UInt16(entries.count))
        end.appendLE(UInt32(centralSize))
        end.appendLE(UInt32(start))
        end.appendLE(UInt16(0))
        try target.write(contentsOf: end)
        try target.synchronize()
    }
}
