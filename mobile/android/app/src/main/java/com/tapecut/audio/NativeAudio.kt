package com.tapecut.audio

import androidx.annotation.Keep
import java.io.Closeable
import org.json.JSONObject

internal object NativeAudio {
    init {
        System.loadLibrary("tapecut_audio")
    }

    @Keep
    fun interface Progress {
        fun update(fraction: Double)
    }

    external fun build(paths: Array<String>, layouts: LongArray, readers: Array<AacPlaybackReader?>,
        references: IntArray, fields: LongArray,
        clipGains: FloatArray, trackGains: FloatArray, master: Float): Long
    external fun destroy(handle: Long)
    external fun mix(handle: Long, from: Long, end: Long, frame: Long, count: Int, dest: FloatArray, trackPeaks: FloatArray? = null): Float
    external fun render(handle: Long, start: Long, end: Long, normalize: Boolean,
        ceilingDb: Double, output: String, checkpointPath: String?, checkpointKey: String?, listener: Progress): Double
    external fun checkpointFrames(checkpointPath: String, checkpointKey: String): Long
    external fun resample(input: String, output: String, rate: Int, channels: Int, dest: FloatArray,
        listener: Progress): Long
    external fun inspectMp3(path: String): LongArray?
    external fun openPcm(path: String, frames: Long, byteOffset: Long, channels: Int, encoding: Int): Long
    external fun readPcm(handle: Long, frame: Long, count: Int, output: FloatArray)
    external fun measureMp3(path: String, output: FloatArray, progress: Progress)
    external fun measurePcm(handle: Long, output: FloatArray, progress: Progress)
    external fun closePcm(handle: Long)
    external fun openOutput(): Long
    external fun writeOutput(handle: Long, samples: FloatArray, offset: Int, frames: Int): Int
    external fun readOutputFrame(handle: Long): Long
    external fun outputUnderruns(handle: Long): Int
    external fun closeOutput(handle: Long)
}

internal class Mix(val handle: Long, val trackIds: List<String>, private val sourceLease: Closeable?,
    private val readers: List<AacPlaybackReader?>) : Closeable {

    override fun close() {
        try {
            NativeAudio.destroy(handle)
        } finally {
            readers.forEach { it?.close() }
            sourceLease?.close()
        }
    }

    companion object {
        fun fromProject(project: JSONObject, sourceLease: Closeable? = null, readAhead: Boolean = false,
            cancelled: () -> Boolean = { false }): Mix =
            try {
                build(project, sourceLease, readAhead, cancelled)
            } catch (failure: Throwable) {
                sourceLease?.close()
                throw failure
            }

        private fun build(project: JSONObject, sourceLease: Closeable?, readAhead: Boolean,
            cancelled: () -> Boolean): Mix {
            val tracks = project.getJSONArray("tracks")
            val clips = project.getJSONArray("clips")
            val sources = project.getJSONArray("sources")
            require(tracks.length() <= 128 && clips.length() <= 4096 && sources.length() <= 256) {
                "This arrangement exceeds the audio engine limits."
            }

            val trackIndexes = HashMap<String, Int>(tracks.length())
            val sourceMaps = HashMap<String, PcmSource>(sources.length())
            for (i in 0 until sources.length()) {
                val source = sources.getJSONObject(i)
                if (source.has("pcmPath")) sourceMaps[source.getString("id")] = PcmSource.fromJson(source)
            }
            val anySolo = (0 until tracks.length()).any { tracks.getJSONObject(it).optBoolean("solo") }
            val trackGains = FloatArray(tracks.length()) { index ->
                val track = tracks.getJSONObject(index)
                trackIndexes[track.getString("id")] = index
                val audible = if (anySolo) track.optBoolean("solo") else !track.optBoolean("mute")
                if (audible) track.optDouble("gain", 1.0).toFloat() else 0f
            }
            val activeSources = mutableListOf<PcmSource>()
            val sourceIndexes = mutableMapOf<String, Int>()
            val references = IntArray(clips.length() * 2)
            val fields = LongArray(clips.length() * 5)
            val gains = FloatArray(clips.length())

            for (i in 0 until clips.length()) {
                val clip = clips.getJSONObject(i)
                val sourceId = clip.getString("sourceId")
                val source = sourceIndexes.getOrPut(sourceId) {
                    val source = sourceMaps[sourceId] ?: error("An audio source needs to be prepared.")
                    activeSources.add(source)
                    activeSources.lastIndex
                }
                references[i * 2] = source
                references[i * 2 + 1] = trackIndexes[clip.getString("trackId")]
                    ?: error("A clip has no matching track.")

                val sourceStart = clip.getLong("inFrame")
                val sourceEnd = clip.getLong("outFrame")
                require(sourceStart >= 0 && sourceEnd > sourceStart) { "A clip has an invalid source range." }
                fields[i * 5] = clip.getLong("start")
                fields[i * 5 + 1] = sourceStart
                fields[i * 5 + 2] = sourceEnd - sourceStart
                fields[i * 5 + 3] = clip.optLong("fadeIn")
                fields[i * 5 + 4] = clip.optLong("fadeOut")
                gains[i] = clip.optDouble("gain", 1.0).toFloat()
            }
            val paths = activeSources.map { it.file.absolutePath }.toTypedArray()
            val layouts = LongArray(activeSources.size * 4)
            activeSources.forEachIndexed { index, source -> source.layout().copyInto(layouts, index * 4) }
            val trackIds = List(tracks.length()) { tracks.getJSONObject(it).getString("id") }
            val readers = activeSources.map { it.playbackReader(readAhead, cancelled) }
            try {
                val handle = NativeAudio.build(paths, layouts, readers.toTypedArray(), references, fields, gains, trackGains,
                    project.optDouble("masterGain", 1.0).toFloat())
                return Mix(handle, trackIds, sourceLease, readers)
            } catch (failure: Throwable) {
                readers.forEach { it?.close() }
                throw failure
            }
        }
    }
}
