package com.tapecut.storage

import android.content.Context
import android.os.Build
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.RandomAccessFile
import java.util.zip.ZipFile

/** Durable state for one immutable render request. Job IDs can change when JS offers a retry. */
internal class ExportRecovery(
    private val context: Context,
    private val storage: TapeCutStorage,
) {
    private val root = File(context.filesDir, "render-jobs")
    private val rendererTag by lazy(::nativeBuildTag)

    internal data class Workspace(
        val key: String,
        val folder: File,
        val destination: File,
        val frames: Long,
        val revision: Long,
        val format: String,
        val normalize: Boolean,
    ) {
        var appliedGain: Double? = null
        var peaks: JSONArray? = null

        fun restoreSummary(state: JSONObject) {
            appliedGain = state.optDouble("appliedGain").takeIf { it.isFinite() && it >= 0 }
            peaks = state.optJSONArray("peaks")
        }

        val wave get() = File(folder, "mix.wav")
        val mp3 get() = File(folder, "mix.mp3.part")
        val checkpoint get() = File(folder, "mix.checkpoint")
        val stateFile get() = File(folder, "state.json")

        fun readyWave(): Boolean = validWave(wave, frames)

        fun completed(): JSONObject? {
            val valid = if (format == "wav") validWave(destination, frames) else validMp3(destination, frames)
            if (!valid) return null
            return JSONObject()
                .put("path", destination.absolutePath).put("name", destination.name)
                .put("bytes", destination.length()).put("revision", revision)
                .putOpt("appliedGain", appliedGain).putOpt("peaks", peaks)
        }

        fun cleanWork() {
            folder.listFiles().orEmpty().filter { it.name != "state.json" }.forEach { it.delete() }
        }
    }

    fun begin(
        id: String,
        payload: JSONObject,
        sources: JSONArray,
        filename: String,
        frames: Long,
        revision: Long,
    ): Workspace {
        require(frames in 1..1_073_741_814L) { "Choose a valid export range." }
        val settings = JSONObject(payload.toString()).apply { remove("jobId") }
        val assets = JSONArray()
        repeat(sources.length()) { i ->
            val source = sources.getJSONObject(i)
            val handle = source.getString("id")
            val owned = checkNotNull(storage.metadata(handle)) { "Audio for this source is unavailable." }
            assets.put(JSONObject().put("id", handle).put("sha256", owned.getString("sha256")))
        }
        val spec = JSONObject().put("renderer", rendererTag).put("settings", settings).put("assets", assets)
        val fingerprint = EditorStateStore.sha256(canonical(spec))
        val folder = File(root, fingerprint)
        check(folder.isDirectory || folder.mkdirs()) { "TapeCut could not prepare an export folder." }
        val workspace = Workspace(
            fingerprint,
            folder,
            storage.newExport(filename, fingerprint),
            frames,
            revision,
            payload.getString("format"),
            payload.optBoolean("normalize"),
        )
        if (workspace.stateFile.isFile) workspace.restoreSummary(read(workspace.stateFile))
        else write(workspace, "preparing", 0.0)
        registerAlias(id, workspace)
        return workspace
    }

    fun registerAlias(id: String, workspace: Workspace) {
        storage.writeDocument(alias(id), JSONObject().put("key", workspace.key))
    }

    fun write(workspace: Workspace, stage: String, progress: Double) {
        val descriptor = JSONObject().put("stage", stage).put("progress", progress)
            .put("destinationName", workspace.destination.name).put("frames", workspace.frames)
            .put("revision", workspace.revision).put("format", workspace.format)
            .put("normalize", workspace.normalize)
            .putOpt("appliedGain", workspace.appliedGain).putOpt("peaks", workspace.peaks)
        storage.writeDocument(workspace.stateFile, descriptor)
    }

    fun inspect(id: String, checkpointFrames: (File, String) -> Long?): JSONObject {
        val (workspace, state) = restore(id) ?: return JSONObject().put("stage", "unknown")
        workspace.completed()?.let {
            return JSONObject().put("stage", "complete").put("progress", 1).put("result", it)
        }
        val stage = state.optString("stage")
        if (stage == "cancelled" || stage == "failed") return JSONObject().put("stage", stage)

        val waveFinished = workspace.readyWave()
        val frames = if (waveFinished) workspace.frames else checkpointFrames(workspace.checkpoint, workspace.key)
        val fraction = frames?.let { (it.toDouble() / workspace.frames).coerceIn(0.0, 1.0) } ?: 0.0
        val waveProgress = if (workspace.normalize && frames != null) 0.5 + 0.5 * fraction else fraction
        return JSONObject().put("stage", "interrupted")
            .put("progress", waveProgress * if (workspace.format == "mp3") 0.75 else 0.98)
            .put("canResumeWav", frames != null)
            .put("completedFrames", frames ?: 0L)
            .put("encodingRestarts", waveFinished && workspace.format == "mp3")
    }

    fun discard(id: String) {
        val (workspace, _) = restore(id) ?: return
        if (workspace.completed() == null) {
            workspace.cleanWork()
            write(workspace, "cancelled", 0.0)
        }
    }

    private fun restore(id: String): Pair<Workspace, JSONObject>? = runCatching {
        val key = read(alias(id)).getString("key")
        require(key.matches(Regex("[0-9a-f]{64}")))
        val folder = File(root, key)
        val state = read(File(folder, "state.json"))
        val workspace = Workspace(
            key,
            folder,
            storage.newExport(state.getString("destinationName"), key),
            state.getLong("frames"),
            state.getLong("revision"),
            state.getString("format"),
            state.optBoolean("normalize"),
        )
        workspace.restoreSummary(state)
        workspace to state
    }.getOrNull()

    private fun alias(id: String) = File(root, "id-$id.json")

    private fun read(file: File) = JSONObject(AtomicFile(file).readFully().toString(Charsets.UTF_8))

    private fun nativeBuildTag(): String {
        val app = context.applicationInfo
        val libraries = (listOf(app.sourceDir) + app.splitSourceDirs.orEmpty()).flatMap { apk ->
            runCatching {
                ZipFile(apk).use { zip ->
                    Build.SUPPORTED_ABIS.flatMap { abi ->
                        listOf("libtapecut_audio.so", "libtapecut_mp3.so", "libmp3lame.so").mapNotNull { library ->
                            val name = "lib/$abi/$library"
                            zip.getEntry(name)?.let { "$name:${it.crc}:${it.size}" }
                        }
                    }
                }
            }.getOrDefault(emptyList())
        }
        val build = libraries.sorted().joinToString("|").ifBlank {
            context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime.toString()
        }
        // Change the prefix if staging, canonical source preparation, or command semantics change.
        return "tapecut-android-render-v1|$build"
    }

    companion object {
        fun key(payload: JSONObject): String {
            val id = payload.getString("jobId")
            require(id.isNotBlank() && id.length <= 256) { "Invalid export identifier." }
            return EditorStateStore.sha256(id)
        }

        fun requestKey(payload: JSONObject): String {
            val settings = JSONObject(payload.toString()).apply { remove("jobId") }
            return EditorStateStore.sha256(canonical(settings))
        }

        private fun canonical(value: Any?): String = when (value) {
            null, JSONObject.NULL -> "null"
            is JSONObject -> value.keys().asSequence().sorted().joinToString(",", "{", "}") {
                JSONObject.quote(it) + ":" + canonical(value.get(it))
            }
            is JSONArray -> (0 until value.length()).joinToString(",", "[", "]") { canonical(value.get(it)) }
            is String -> JSONObject.quote(value)
            is Number -> JSONObject.numberToString(value)
            else -> value.toString()
        }

        private fun validWave(file: File, frames: Long): Boolean {
            if (!file.isFile || file.length() != 44 + frames * 4) return false
            return runCatching {
                RandomAccessFile(file, "r").use { audio ->
                    if (audio.readInt() != 0x52494646) return@use false // RIFF
                    if (Integer.reverseBytes(audio.readInt()).toLong() and 0xffffffffL != file.length() - 8) return@use false
                    if (audio.readInt() != 0x57415645) return@use false // WAVE
                    if (audio.readInt() != 0x666d7420 || Integer.reverseBytes(audio.readInt()) != 16) return@use false
                    if (Integer.reverseBytes(audio.readInt()) != 0x00020001 || // stereo PCM
                        Integer.reverseBytes(audio.readInt()) != 48000 ||
                        Integer.reverseBytes(audio.readInt()) != 192000 ||
                        Integer.reverseBytes(audio.readInt()) != 0x00100004) return@use false
                    audio.readInt() == 0x64617461 && // data
                        (Integer.reverseBytes(audio.readInt()).toLong() and 0xffffffffL) == frames * 4
                }
            }.getOrDefault(false)
        }

        // The bundled encoder writes MPEG-1 Layer III stereo, 48 kHz, with an Info/LAME first frame.
        private fun validMp3(file: File, frames: Long): Boolean = file.isFile && runCatching {
            RandomAccessFile(file, "r").use { audio ->
                val header = audio.readInt()
                if (header ushr 16 != 0xfffb || (header ushr 10 and 3) != 1 ||
                    (header ushr 6 and 3) == 3) return@use false
                val kbps = when (header ushr 12 and 15) {
                    9 -> 128
                    11 -> 192
                    13 -> 256
                    14 -> 320
                    else -> return@use false
                }
                val frameBytes = kbps * 3L
                audio.seek(36)
                if (audio.readInt() != 0x496e666f || audio.readInt() != 15) return@use false
                val packets = audio.readInt().toLong() and 0xffffffffL
                val size = audio.readInt().toLong() and 0xffffffffL
                if (packets == 0L || size != file.length() || (packets + 1) * frameBytes != size) return@use false
                audio.seek(156)
                if (audio.readInt() != 0x4c414d45) return@use false
                audio.seek(177)
                val packed = (audio.readUnsignedByte() shl 16) or (audio.readUnsignedByte() shl 8) or audio.readUnsignedByte()
                val delay = packed ushr 12
                val padding = packed and 0xfff
                if (packets * 1152 - delay - padding != frames) return@use false
                audio.seek(size - frameBytes)
                (audio.readInt() ushr 10) == (header ushr 10)
            }
        }.getOrDefault(false)

    }
}
