package com.tapecut.storage

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.security.MessageDigest

/** Relinks an owned source only when the selected bytes match its saved identity. */
internal class SourceRecovery(context: Context, private val storage: TapeCutStorage) {
    private val staging = File(context.filesDir, "staging")

    fun status(sourceIds: JSONArray): JSONObject {
        require(sourceIds.length() <= 250) { "Check up to 250 sources at a time." }
        val ids = (0 until sourceIds.length()).map { TapeCutStorage.checkedId(sourceIds.getString(it)) }.toSet()
        val missing = ids.filterNot { id ->
            val privateSource = privateMetadata(id)
            val identity = privateSource?.let(::identity)
            val original = storage.original(id)
            identity != null && original.isFile && original.length() == identity.bytes
        }
        return JSONObject().put("missing", JSONArray(missing))
    }

    fun relink(id: String, input: InputStream): Boolean {
        TapeCutStorage.checkedId(id)
        val committed = storage.editorState.committedSources(setOf(id))[id]
        val privateSource = privateMetadata(id)
        val expected = committed?.let(::identity) ?: privateSource?.let(::identity)
            ?: error("TapeCut cannot verify this source. Restore it from a project backup.")
        val verified = when {
            committed != null && identity(committed) == expected -> committed
            privateSource != null && identity(privateSource) == expected -> privateSource
            else -> error("TapeCut cannot verify this source. Restore it from a project backup.")
        }
        val metadata = JSONObject(verified.toString())
        if (privateSource != null && identity(privateSource) == expected) {
            for (field in listOf("streamIndex", "originalSampleRate", "codec", "mimeType")) {
                if (!metadata.has(field)) metadata.putOpt(field, privateSource.opt(field))
            }
        }
        val temporary = File.createTempFile("relink-", ".part", staging)
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            val length = try {
                TapeCutStorage.copy(input, temporary, expected.bytes, digest)
            } catch (failure: IllegalArgumentException) {
                throw IllegalArgumentException(mismatch, failure)
            }
            val hash = digest.digest().joinToString("") { "%02x".format(it) }
            require(length == expected.bytes && hash == expected.hash) { mismatch }
            val owned = storage.original(id)
            val directory = checkNotNull(owned.parentFile)
            storage.withSourceMutation(id) {
                check(directory.isDirectory || directory.mkdirs()) { "TapeCut could not restore this source folder." }
                check(temporary.renameTo(owned)) { "TapeCut could not restore the original file." }
                storage.writeDocument(File(directory, "source.json"), metadata)
            }
            return true
        } finally {
            temporary.delete()
        }
    }

    private fun privateMetadata(id: String): JSONObject? = runCatching { storage.metadata(id) }.getOrNull()

    private data class Identity(val bytes: Long, val hash: String)

    private fun identity(source: JSONObject): Identity? {
        val bytes = source.optLong("bytes", -1)
        val hash = source.optString("sha256").lowercase()
        val channels = source.optInt("channels")
        val frames = source.optLong("frames")
        return if (bytes in 1..TapeCutStorage.MAX_ORIGINAL_BYTES && hash.matches(sha256) &&
            channels in 1..32 && frames > 0
        ) Identity(bytes, hash) else null
    }

    companion object {
        private const val mismatch = "This file does not match the original audio. Choose the original file."
        private val sha256 = Regex("[0-9a-f]{64}")
    }
}
