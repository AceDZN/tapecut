package com.tapecut.storage

import android.content.Context
import android.os.Build
import android.os.Process
import android.util.AtomicFile
import com.tapecut.audio.AudioDecoder
import com.tapecut.audio.PcmSource
import com.tapecut.audio.TapeCutAudio
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock

/** Owns editor files. PCM cache reservations serialize population per immutable source. */
class TapeCutStorage(context: Context, private val audio: TapeCutAudio) {
    private val originals = directory(context.filesDir, "originals")
    private val cache = directory(context.cacheDir, "tapecut-pcm")
    private val exports = directory(context.filesDir, "exports")
    val inbox = directory(context.filesDir, "inbox")
    private val staging = directory(context.filesDir, "staging")
    internal val editorState = EditorStateStore(context)
    private val cacheGuard = Any()
    private val cacheUsers = mutableMapOf<String, CacheUse>()
    private var cacheTrimPending = false
    private val overviewProgress = ConcurrentHashMap<String, Pair<List<Float>, Long>>()
    private val peaking = ConcurrentHashMap.newKeySet<String>()
    private val peakWorker = Executors.newSingleThreadExecutor { task ->
        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            task.run()
        }, "TapeCut source waveforms")
    }

    private class CacheUse {
        val population = ReentrantLock()
        var pins = 0
        var clearWhenIdle = false
    }

    init {
        staging.listFiles()?.forEach { it.deleteRecursively() }
        inbox.listFiles()?.filterNot { File(it,"incoming.json").isFile }?.forEach { it.deleteRecursively() }
        trimPcmCache()
        exports.listFiles()?.forEach { folder ->
            folder.listFiles()?.filter { it.name.endsWith(".partial") || it.name.endsWith(".wav.part") }
                ?.forEach { it.delete() }
            if (folder.list()?.isEmpty() == true) folder.delete()
        }
    }

    fun original(id: String): File = File(sourceDirectory(id), "original")
    fun pcm(id: String): File = File(cache, "${checkedId(id)}.f32")

    fun metadata(id: String): JSONObject? {
        val file = File(sourceDirectory(id), "source.json")
        return if (file.isFile) JSONObject(file.readText()) else null
    }

    @JvmOverloads
    fun store(
        input: InputStream,
        name: String,
        mimeType: String?,
        id: String = UUID.randomUUID().toString(),
        streamIndex: Int? = null,
        expectedBytes: Long? = null,
        checkCancelled: () -> Unit = {},
        progress: (String, Double?) -> Unit = { _, _ -> },
        expectedFrames: Long? = null,
    ): JSONObject {
        checkCancelled()
        val destination = sourceDirectory(id)
        require(!destination.exists()) { "This audio source already exists." }
        val work = directory(staging, UUID.randomUUID().toString())
        val stagedOriginal = File(work, "original")
        val stagedPcm = File(cache, "${checkedId(id)}.partial")
        try {
            val digest = MessageDigest.getInstance("SHA-256")
            progress("Copying", null)
            trimPcmCache(expectedBytes?.coerceIn(0, MAX_ORIGINAL_BYTES) ?: 0)
            val bytes = copy(input, stagedOriginal, MAX_ORIGINAL_BYTES, digest, checkCancelled, ::trimPcmCache) { copied ->
                val fraction = expectedBytes?.takeIf { it > 0 && copied <= it }?.let { copied.toDouble() / it }
                progress("Copying", fraction)
            }
            require(bytes > 0) { "This file is empty." }
            checkCancelled()
            progress("Reading audio", null)
            val direct = AudioDecoder.directSource(stagedOriginal, streamIndex)
            val preview: (Double) -> Unit = { progress("Preparing preview", it) }
            val prepared = if (direct != null) AudioDecoder.prepareDirect(direct)
                else AudioDecoder.prepareSeekableMp3(stagedOriginal, streamIndex, expectedFrames, checkCancelled)
                    ?: AudioDecoder.prepareSeekableAac(stagedOriginal, streamIndex, checkCancelled, preview)
                    ?: audio.prepare(stagedOriginal, stagedPcm, streamIndex, checkCancelled, preview, ::trimPcmCache,
                    decodeProgress = { progress("Reading audio", it) })
            checkCancelled()
            require(prepared.frames in 1..MAX_SOURCE_FRAMES) {
                "Choose an audio source up to two hours long."
            }
            val source = JSONObject()
                .put("id", id)
                .put("name", name)
                .put("frames", prepared.frames)
                .put("channels", prepared.channels)
                .put("streamIndex", prepared.streamIndex)
                .put("originalSampleRate", prepared.originalSampleRate)
                .put("codec", prepared.codec)
                .put("peaks", JSONArray(prepared.peaks.map { it.toDouble() }))
                .put("mimeType", mimeType ?: "application/octet-stream")
                .put("sha256", digest.digest().joinToString("") { "%02x".format(it) })
                .put("bytes", bytes)
            if (prepared.previewAccess != null) {
                source.put("previewAccess", prepared.previewAccess)
                    .put("previewFrames", prepared.previewFrames)
            }
            if (prepared.peaks.isEmpty()) source.put("peakState", "preparing")
            if (prepared.codec == "audio/mpeg") source.put("mp3SeekVersion", mp3SeekVersion)
            write(AtomicFile(File(work, "source.json")), source.toString().toByteArray(Charsets.UTF_8))
            checkCancelled()
            if (direct == null && prepared.previewAccess == null) {
                check(stagedPcm.renameTo(pcm(id))) { "TapeCut could not prepare this source." }
                pcm(id).setLastModified(System.currentTimeMillis())
            }
            if (!work.renameTo(destination)) {
                pcm(id).delete()
                error("TapeCut could not save this source.")
            }
            return source
        } finally {
            stagedPcm.delete()
            work.deleteRecursively()
            trimPcmCache()
        }
    }

    fun ensurePcm(id: String): File =
        withCache(listOf(id), {}, ::populatePcm, trim = false) { it.getValue(id) }

    fun <T> withPreparedPcm(ids: List<String>, cancelled: () -> Unit = {},
        action: (Map<String, File>) -> T): T = withCache(ids, cancelled, ::populatePcm, action = action)

    fun <T> withRenderSources(ids: List<String>, cancelled: () -> Unit = {},
        action: (Map<String, PcmSource>) -> T): T = withCache(ids, cancelled, ::resolveRenderSource, action = action)

    /** Called while an outer prepared-source reservation is still held. */
    fun retainRenderSources(ids: List<String>): Closeable {
        val reservations = reserveCache(ids)
        val closed = AtomicBoolean()
        return Closeable {
            if (closed.compareAndSet(false, true)) {
                releaseCache(reservations)
                if (synchronized(cacheGuard) { cacheTrimPending }) trimPcmCache()
            }
        }
    }

    private fun <V, T> withCache(ids: List<String>, cancelled: () -> Unit = {},
        prepare: (String, () -> Unit) -> V, trim: Boolean = true, action: (Map<String, V>) -> T): T {
        val reservations = reserveCache(ids)
        try {
            val prepared = reservations.mapValues { (id, use) ->
                cancelled()
                while (!use.population.tryLock(100, TimeUnit.MILLISECONDS)) cancelled()
                try {
                    cancelled()
                    prepare(id, cancelled)
                } finally {
                    use.population.unlock()
                }
            }
            cancelled()
            return action(prepared)
        } finally {
            releaseCache(reservations)
            if (trim) trimPcmCache()
        }
    }

    /** Atomically replaces metadata or originals for a hash-identical source. */
    fun <T> withSourceMutation(id: String, clearPcm: Boolean = true, action: () -> T): T {
        val reservations = reserveCache(listOf(id))
        val use = reservations.getValue(id)
        try {
            return use.population.withLock {
                action().also { if (clearPcm) synchronized(cacheGuard) { use.clearWhenIdle = true } }
            }
        } finally {
            releaseCache(reservations)
        }
    }

    private fun reserveCache(ids: List<String>): Map<String, CacheUse> {
        val unique = ids.map(::checkedId).distinct()
        return synchronized(cacheGuard) {
            unique.associateWith { id ->
                cacheUsers.getOrPut(id, ::CacheUse).also { it.pins++ }
            }
        }
    }

    private fun releaseCache(reservations: Map<String, CacheUse>) = synchronized(cacheGuard) {
        for ((id, use) in reservations) {
            use.pins--
            if (use.pins == 0) {
                if (use.clearWhenIdle) pcm(id).delete()
                cacheUsers.remove(id)
            }
        }
    }

    fun sourceMetadata(ids: JSONArray): JSONObject {
        require(ids.length() <= 250) { "Check up to 250 sources at a time." }
        val updates = JSONArray()
        repeat(ids.length()) { index ->
            val id = checkedId(ids.getString(index))
            val source = metadata(id) ?: return@repeat
            if (source.optString("peakState") == "preparing") {
                schedulePeaks(id)
            }
            val partial = overviewProgress[id].takeIf { source.optString("peakState") == "preparing" }
            updates.put(JSONObject().put("id", id)
                .put("peaks", source.optJSONArray("peaks") ?: JSONArray())
                .putOpt("previewFrames", source.opt("previewFrames"))
                .putOpt("overviewPeaks", partial?.first?.let { JSONArray(it) })
                .putOpt("overviewFrames", partial?.second)
                .putOpt("peakState", source.opt("peakState"))
                .putOpt("peakError", source.opt("peakError")))
        }
        return JSONObject().put("sources", updates)
    }

    fun closePeakWorker() {
        peakWorker.shutdownNow()
    }

    private fun schedulePeaks(id: String) {
        if (!peaking.add(id)) return
        try {
            peakWorker.execute {
                val identity = runCatching { metadata(id)?.getString("sha256") }.getOrNull()
                try {
                    if (identity == null) return@execute
                    val peaks = withRenderSources(listOf(id)) { sources ->
                        AudioDecoder.measureOverview(sources.getValue(id), { prefix, frames ->
                            overviewProgress[id] = prefix to frames
                        }) {
                            if (Thread.currentThread().isInterrupted) throw InterruptedException()
                        }
                    }
                    publishPeaks(id, identity, JSONArray(peaks))
                } catch (_: Exception) {
                    if (identity != null && !peakWorker.isShutdown && !Thread.currentThread().isInterrupted) {
                        publishPeaks(id, identity, null)
                    }
                } finally {
                    overviewProgress.remove(id)
                    peaking.remove(id)
                }
            }
        } catch (_: RejectedExecutionException) {
            peaking.remove(id)
        }
    }

    private fun publishPeaks(id: String, identity: String, peaks: JSONArray?) {
        updateOverview(id, identity) { latest ->
            if (peaks != null) {
                latest.put("peaks", peaks).put("peakState", "ready").put("previewFrames", latest.getLong("frames"))
            } else {
                latest.put("peakState", "failed").put("peakError", "Waveform preparation did not finish.")
            }
        }
    }

    private fun updateOverview(id: String, identity: String, update: (JSONObject) -> Unit) {
        withSourceMutation(id, clearPcm = false) {
            val latest = metadata(id) ?: return@withSourceMutation
            if (latest.optString("sha256") != identity || latest.optString("peakState") != "preparing") return@withSourceMutation
            update(latest)
            writeDocument(File(sourceDirectory(id), "source.json"), latest)
        }
    }

    private fun resolveRenderSource(id: String, cancelled: () -> Unit): PcmSource {
        val ownedOriginal = original(id)
        val metadata = checkNotNull(metadata(id)) { "Audio for this source is unavailable." }
        check(ownedOriginal.isFile) { "Audio for this source is unavailable." }
        val streamIndex = metadata.optInt("streamIndex", -1).takeIf { it >= 0 }
        if (Build.VERSION.SDK_INT >= 36 && streamIndex != null && metadata.optString("previewAccess") == "aac-seek") {
            return PcmSource.aac(ownedOriginal, metadata.getLong("frames"), metadata.getInt("channels"), streamIndex)
        }
        if (streamIndex == 0 && metadata.optString("codec") == "audio/mpeg") {
            val frames = metadata.getLong("frames")
            val channels = metadata.getInt("channels")
            if (metadata.optString("previewAccess") == "mp3-seek") {
                return PcmSource.mp3(ownedOriginal, frames, channels)
            }
            if (metadata.optInt("mp3SeekVersion") != mp3SeekVersion) {
                // Older projects keep their timeline. Switch only when seeking
                // produces exactly the same duration and channel geometry.
                val seekable = AudioDecoder.prepareSeekableMp3(ownedOriginal, 0, frames, cancelled)
                    ?.takeIf { it.channels == channels }
                metadata.put("mp3SeekVersion", mp3SeekVersion)
                if (seekable != null) metadata.put("previewAccess", seekable.previewAccess)
                writeDocument(File(sourceDirectory(id), "source.json"), metadata)
                if (seekable != null) return PcmSource.mp3(ownedOriginal, frames, channels)
            }
        }
        val direct = AudioDecoder.directSource(ownedOriginal, streamIndex)
        if (direct == null) return PcmSource(populatePcm(id, cancelled), metadata.getLong("frames"))
        check(direct.frames == metadata.getLong("frames") &&
            (streamIndex == null || direct.channels == metadata.getInt("channels"))) {
            "The source produced a different audio stream or duration when reopened."
        }
        if (streamIndex == null) {
            metadata.put("streamIndex", 0).put("channels", direct.channels)
                .put("originalSampleRate", 48_000).put("codec", "audio/raw")
            writeDocument(File(sourceDirectory(id), "source.json"), metadata)
        }
        return direct
    }

    private fun trimPcmCache(spaceRequired: Long = 0) = synchronized(cacheGuard) {
        val cached = cache.listFiles { file -> file.isFile && file.name.endsWith(".f32") }.orEmpty()
        var resident = cached.sumOf(File::length)
        var available = cache.usableSpace
        val budget = if (available < lowSpaceThreshold) lowSpacePcmBudget else pcmBudget
        val targetFree = copyReserve + spaceRequired
        if (resident > budget || available < targetFree) {
            val oldestFirst = cached.sortedBy(File::lastModified)
            val newest = oldestFirst.lastOrNull()
            for (file in oldestFirst) {
                if (file.nameWithoutExtension in cacheUsers) continue
                // A single long decoded source can exceed the budget. Keep the
                // freshest cache when disk space permits so the next read can use it.
                if (file == newest && available >= targetFree) continue
                val bytes = file.length()
                if (file.delete()) {
                    if (available < targetFree) available = cache.usableSpace
                    resident -= bytes
                }
                if (resident <= budget && available >= targetFree) break
            }
        }
        cacheTrimPending = resident > budget && cached.count(File::isFile) > 1
    }

    private fun populatePcm(id: String, cancelled: () -> Unit): File {
        val ownedOriginal = original(id)
        check(ownedOriginal.isFile) { "Audio for this source is unavailable." }
        val decoded = pcm(id)
        val source = checkNotNull(metadata(id)) { "Audio for this source is unavailable." }
        val expectedBytes = source.getLong("frames") * PCM_BYTES_PER_FRAME
        val streamIndex = source.optInt("streamIndex", -1).takeIf { it >= 0 }
        if (decoded.isFile && decoded.length() == expectedBytes && streamIndex != null) {
            decoded.setLastModified(System.currentTimeMillis())
            return decoded
        }
        trimPcmCache(expectedBytes)
        val partial = File(cache, "${checkedId(id)}.partial")
        try {
            val prepared = audio.prepare(ownedOriginal, partial, streamIndex, checkCancelled = cancelled,
                reclaimSpace = ::trimPcmCache)
            cancelled()
            check(prepared.frames == source.getLong("frames") && partial.length() == expectedBytes &&
                (streamIndex == null || prepared.channels == source.getInt("channels")) &&
                (streamIndex == null || prepared.streamIndex == streamIndex)) {
                "The source produced a different audio stream or duration when decoded again."
            }
            if (streamIndex == null) {
                source.put("streamIndex", prepared.streamIndex).put("channels", prepared.channels)
                    .put("originalSampleRate", prepared.originalSampleRate)
                    .put("codec", prepared.codec)
                writeDocument(File(sourceDirectory(id), "source.json"), source)
            }
            check(partial.renameTo(decoded)) { "TapeCut could not rebuild this audio cache." }
            decoded.setLastModified(System.currentTimeMillis())
        } finally {
            partial.delete()
        }
        return decoded
    }

    fun remove(id: String) {
        sourceDirectory(id).deleteRecursively()
        pcm(id).delete()
    }

    internal fun reclaimRemovedSource(id: String): Boolean = synchronized(cacheGuard) {
        if (cacheUsers.containsKey(id)) return@synchronized false
        val directory = sourceDirectory(id)
        val resolved = File(originals.canonicalFile, directory.name)
        if (directory.canonicalFile != resolved || (directory.exists() && !directory.isDirectory)) {
            return@synchronized false
        }
        val ownedNames = setOf("original", "source.json", "source.json.bak", "source.json.new")
        val children = if (directory.exists()) directory.listFiles() ?: return@synchronized false else emptyArray()
        if (children.any { it.name !in ownedNames || !it.isFile || it.canonicalFile != File(resolved, it.name) }) {
            return@synchronized false
        }
        val decoded = pcm(id)
        if (decoded.exists() && (!decoded.isFile || decoded.canonicalFile != File(cache.canonicalFile, decoded.name))) {
            return@synchronized false
        }
        if (children.any { !it.delete() }) return@synchronized false
        if (directory.exists() && !directory.delete()) return@synchronized false
        !decoded.exists() || decoded.delete()
    }

    fun writeDocument(file: File, value: JSONObject) {
        write(AtomicFile(file), value.toString().toByteArray(Charsets.UTF_8))
    }

    fun newExport(name: String, key: String? = null): File {
        require(key == null || key.matches(Regex("[0-9a-f]{64}"))) { "Invalid export identifier." }
        val sanitized = name.map { if (it.isISOControl() || it in "/\\:") '_' else it }
            .joinToString("").trim().trim('.')
        val extension = sanitized.substringAfterLast('.', "").takeIf { it in listOf("wav", "mp3", "tapecut") }
        val stem = (if (extension == null) sanitized else sanitized.substringBeforeLast('.')).ifBlank { "TapeCut" }
        val points = stem.codePoints().limit(56).toArray()
        val safeName = String(points, 0, points.size) + (extension?.let { ".$it" } ?: "")
        return File(directory(exports, key ?: UUID.randomUUID().toString()), safeName)
    }

    fun artifact(path: String): File {
        val file = File(path).canonicalFile
        require(file.parentFile?.parentFile == exports.canonicalFile && file.isFile && !file.name.endsWith(".partial")) {
            "This export is unavailable. Prepare a fresh export and try again."
        }
        return file
    }

    fun clearCache() {
        synchronized(cacheGuard) {
            for (use in cacheUsers.values) use.clearWhenIdle = true
            cache.listFiles()?.filter { it.name.endsWith(".f32") }?.forEach { file ->
                if (file.nameWithoutExtension !in cacheUsers) file.delete()
            }
        }
    }

    fun usage(): JSONObject {
        val projects = editorState.load()?.optJSONArray("projects") ?: JSONArray()
        val live = mutableSetOf<String>()
        val trash = mutableSetOf<String>()
        repeat(projects.length()) { i ->
            val project = projects.optJSONObject(i) ?: return@repeat
            val ids = if (project.optLong("trashedAt") > 0) trash else live
            val sources = project.optJSONArray("sources") ?: return@repeat
            repeat(sources.length()) { index ->
                sources.optJSONObject(index)?.optString("id")?.takeIf { uuid.matches(it) }?.let(ids::add)
            }
        }
        val trashBytes = (trash - live).sumOf { treeSize(sourceDirectory(it)) }
        return JSONObject()
            .put("originals", treeSize(originals) + treeSize(inbox) - trashBytes)
            .put("cache", treeSize(cache))
            .put("projects", editorState.bytes())
            .put("exports", treeSize(exports))
            .put("trash", trashBytes)
    }

    private fun sourceDirectory(id: String) = File(originals, checkedId(id))

    private fun write(file: AtomicFile, bytes: ByteArray) {
        val stream = file.startWrite()
        try {
            stream.write(bytes)
            stream.fd.sync()
            file.finishWrite(stream)
        } catch (failure: Exception) {
            file.failWrite(stream)
            throw failure
        }
    }

    companion object {
        const val MAX_ORIGINAL_BYTES = 4L * 1024 * 1024 * 1024
        private const val copyReserve = 32L * 1024 * 1024
        private const val copySpaceInterval = 8L * 1024 * 1024
        private const val mp3SeekVersion = 1
        private const val pcmBudget = 512L * 1024 * 1024
        private const val lowSpacePcmBudget = 256L * 1024 * 1024
        private const val lowSpaceThreshold = 1024L * 1024 * 1024
        private const val PCM_BYTES_PER_FRAME = 8L
        private const val MAX_SOURCE_FRAMES = 48_000L * 60 * 60 * 2
        private val uuid = Regex("[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}", RegexOption.IGNORE_CASE)

        fun checkedId(id: String): String {
            require(uuid.matches(id)) { "Invalid source identifier." }
            return id
        }

        fun copy(input: InputStream, destination: File, limit: Long, digest: MessageDigest? = null,
            checkCancelled: () -> Unit = {}, reclaimSpace: (Long) -> Unit = {},
            progress: (Long) -> Unit = {}): Long {
            val directory = checkNotNull(destination.parentFile)
            fun checkSpace(bytes: Long) {
                if (directory.usableSpace < copyReserve + bytes) reclaimSpace(bytes)
                check(directory.usableSpace >= copyReserve + bytes) {
                    "There isn’t enough storage to copy this file."
                }
            }
            checkSpace(0)
            var total = 0L
            var nextSpaceCheck = 0L
            FileOutputStream(destination).use { output ->
                val buffer = ByteArray(128 * 1024)
                while (true) {
                    checkCancelled()
                    val count = input.read(buffer)
                    if (count < 0) break
                    if (count == 0) continue
                    total += count
                    require(total <= limit) { "This file is too large to import." }
                    if (total >= nextSpaceCheck) {
                        checkSpace(count.toLong())
                        val room = directory.usableSpace - copyReserve - count
                        nextSpaceCheck = total + room.coerceIn(0, copySpaceInterval)
                    }
                    output.write(buffer, 0, count)
                    digest?.update(buffer, 0, count)
                    progress(total)
                }
                checkCancelled()
                output.fd.sync()
            }
            return total
        }

        private fun directory(parent: File, name: String): File = File(parent, name).also {
            check(it.isDirectory || it.mkdirs()) { "TapeCut could not open its local storage." }
        }

        private fun treeSize(file: File): Long {
            if (!file.isDirectory) return file.length()
            return file.listFiles()?.sumOf { treeSize(it) } ?: 0
        }
    }
}
