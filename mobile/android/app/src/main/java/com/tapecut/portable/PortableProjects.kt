package com.tapecut.portable

import com.tapecut.storage.TapeCutStorage
import org.apache.commons.compress.archivers.zip.ZipArchiveEntry
import org.apache.commons.compress.archivers.zip.ZipFile
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.DigestInputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.zip.CRC32
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream

class PortableProjects(private val storage: TapeCutStorage, private val staging: File) {
    fun exportBundle(project: JSONObject): JSONObject {
        val manifest = ProjectManifest.encode(project) { id ->
            val info = requireNotNull(storage.metadata(id)) { "Locate the missing original before exporting." }
            if (info.has("streamIndex")) info else {
                storage.ensurePcm(id)
                checkNotNull(storage.metadata(id))
            }
        }
        val final = storage.newExport(project.getString("name").take(140) + ".tapecut")
        val partial = File(final.parentFile, final.name + ".partial")
        try {
            FileOutputStream(partial).use { file ->
                val zip = ZipOutputStream(file.buffered())
                zip.use {
                    val data = manifest.toString().toByteArray(Charsets.UTF_8)
                    require(data.size <= MANIFEST_LIMIT) { "Project metadata is too large." }
                    writeEntry(zip, "manifest.json", data.size.toLong(), CRC32().apply { update(data) }.value) {
                        zip.write(data)
                    }
                    for (asset in manifest.rows("assets")) {
                        val media = storage.original(asset.getString("id"))
                        val bytes = asset.getLong("bytes")
                        require(media.isFile && media.length() == bytes) { "An original has changed or is missing." }
                        val crc = CRC32()
                        val digest = MessageDigest.getInstance("SHA-256")
                        DigestInputStream(media.inputStream().buffered(), digest).use { input ->
                            val buffer = ByteArray(64 * 1024)
                            while (true) {
                                val count = input.read(buffer)
                                if (count < 0) break
                                crc.update(buffer, 0, count)
                            }
                        }
                        require(hash(digest) == asset.getString("sha256").lowercase()) { "An original failed verification." }
                        writeEntry(zip, asset.getString("path"), bytes, crc.value) {
                            media.inputStream().use { it.copyTo(zip, 64 * 1024) }
                        }
                    }
                    zip.finish()
                    zip.flush()
                    file.fd.sync()
                }
            }
            require(partial.length() <= ProjectManifest.maxBytes) { "Project exceeds the transfer size limit." }
            check(partial.renameTo(final)) { "Could not finish writing the project." }
            return JSONObject().put("path", final.absolutePath).put("name", final.name).put("bytes", final.length())
        } finally {
            partial.delete()
            if (!final.exists()) final.parentFile?.delete()
        }
    }

    fun importBundle(input: InputStream): JSONObject {
        val file = File.createTempFile("tapecut-archive-", ".partial", staging)
        val imported = mutableListOf<String>()
        try {
            input.use { TapeCutStorage.copy(it, file, ProjectManifest.maxBytes) }
            ZipFile.builder().setFile(file).get().use { zip ->
                val entries = checkedDirectory(zip)
                val manifestEntry = requireNotNull(entries["manifest.json"]) { "Project manifest is missing." }
                require(manifestEntry.size in 1..MANIFEST_LIMIT.toLong()) { "Invalid project manifest size." }
                val manifest = zip.getInputStream(manifestEntry).use { stream ->
                    // Read one byte beyond the declared size without trusting the deflate stream.
                    val bytes = ByteArray(manifestEntry.size.toInt())
                    java.io.DataInputStream(stream).readFully(bytes)
                    require(stream.read() == -1) { "Invalid project manifest size." }
                    JSONObject(bytes.toString(Charsets.UTF_8))
                }
                ProjectManifest.validate(manifest)
                val assets = manifest.rows("assets").associateBy { it.getString("id") }
                require(assets.values.map { it.getString("path") }.toSet() ==
                    entries.keys.filter { it.startsWith("media/") }.toSet()) { "Project media list is inconsistent." }
                val project = manifest.getJSONObject("project")
                val restored = mutableMapOf<String, JSONObject>()
                var expanded = 0L
                for (source in project.rows("sources")) {
                    val asset = assets.getValue(source.getString("assetId"))
                    val entry = entries.getValue(asset.getString("path"))
                    expanded += entry.size
                    require(expanded <= ProjectManifest.maxBytes && entry.size == asset.getLong("bytes")) {
                        "Invalid original size."
                    }
                    val original = File.createTempFile("tapecut-media-", ".partial", staging)
                    try {
                        val digest = MessageDigest.getInstance("SHA-256")
                        zip.getInputStream(entry).use { stream ->
                            require(TapeCutStorage.copy(stream, original, entry.size, digest) == entry.size) {
                                "Incomplete original media."
                            }
                        }
                        require(hash(digest).equals(asset.getString("sha256"), true)) { "Original checksum mismatch." }
                        val id = UUID.randomUUID().toString()
                        val local = original.inputStream().use { stream ->
                            storage.store(stream, source.getString("name"), asset.getString("mimeType"), id,
                                source.getInt("streamIndex"), expectedFrames = source.getLong("durationFrames"))
                        }
                        imported.add(id)
                        require(local.getLong("frames") == source.getLong("durationFrames") &&
                            local.getInt("channels") == source.getInt("channels") &&
                            local.getInt("streamIndex") == source.getInt("streamIndex")) {
                            "This device decoded a different audio stream or duration."
                        }
                        restored[source.getString("id")] = local
                    } finally {
                        original.delete()
                    }
                }
                return ProjectManifest.decode(project, restored)
            }
        } catch (failure: Exception) {
            imported.forEach(storage::remove)
            throw failure
        } finally {
            file.delete()
        }
    }

    private fun checkedDirectory(zip: ZipFile): Map<String, ZipArchiveEntry> {
        val files = mutableMapOf<String, ZipArchiveEntry>()
        val seen = mutableSetOf<String>()
        var total = 0L
        val preview = Regex("previews/[A-Za-z0-9_-][A-Za-z0-9._-]{0,190}")
        for (entry in zip.entries.asSequence()) {
            val name = entry.name
            require(seen.size < 256 && seen.add(name)) { "Too many or duplicate project entries." }
            require(!entry.isUnixSymlink && !entry.generalPurposeBit.usesEncryption() &&
                entry.method in setOf(ZipEntry.STORED, ZipEntry.DEFLATED) && zip.canReadEntryData(entry)) {
                "Unsupported type of project entry."
            }
            if (entry.isDirectory && name in setOf("media/", "previews/")) continue
            require(name == "manifest.json" || ProjectManifest.mediaPath.matches(name) || preview.matches(name)) {
                "Unsupported project entry path."
            }
            require(entry.size in 0..ProjectManifest.maxBytes) { "Invalid entry length." }
            total += entry.size
            require(total <= ProjectManifest.maxBytes) { "Project exceeds the transfer size limit." }
            files[name] = entry
        }
        return files
    }

    private fun writeEntry(out: ZipOutputStream, name: String, bytes: Long, checksum: Long, write: () -> Unit) {
        val entry = ZipEntry(name).apply {
            method = ZipEntry.STORED
            size = bytes
            compressedSize = bytes
            crc = checksum
        }
        out.putNextEntry(entry)
        write()
        out.closeEntry()
    }

    private fun hash(digest: MessageDigest): String = digest.digest().joinToString("") { "%02x".format(it) }

    private companion object {
        const val MANIFEST_LIMIT = 2 * 1024 * 1024
    }
}
