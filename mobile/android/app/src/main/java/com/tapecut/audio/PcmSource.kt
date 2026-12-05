package com.tapecut.audio

import java.io.Closeable
import java.io.File
import org.json.JSONArray
import org.json.JSONObject

/**
 * Immutable audio backed by an original or a canonical float PCM cache.
 * Readers always provide stereo floats on the 48 kHz project timeline.
 */
class PcmSource internal constructor(
    val file: File,
    val frames: Long,
    internal val byteOffset: Long = 0,
    internal val channels: Int = 2,
    internal val encoding: Int = 0,
) {
    internal val isSeekableMp3 get() = encoding == mp3Encoding
    internal val isSeekableAac get() = encoding == aacEncoding

    fun open(): PcmReader = if (encoding == aacEncoding) {
        PcmReader(0, AacWindowReader(file, byteOffset.toInt(), frames))
    } else {
        PcmReader(NativeAudio.openPcm(file.absolutePath, frames, byteOffset, channels, encoding))
    }

    internal fun playbackReader(readAhead: Boolean, cancelled: () -> Boolean): AacPlaybackReader? =
        if (encoding == aacEncoding) AacPlaybackReader(file, byteOffset.toInt(), frames, readAhead, cancelled) else null

    fun putInto(sourceJson: JSONObject) {
        sourceJson.put("pcmPath", file.absolutePath)
            .put("pcmLayout", JSONArray(layout().toList()))
    }

    internal fun layout(): LongArray = longArrayOf(frames, byteOffset, channels.toLong(), encoding.toLong())

    internal companion object {
        private const val aacEncoding = 4
        private const val mp3Encoding = 5

        fun aac(file: File, frames: Long, channels: Int, stream: Int): PcmSource =
            PcmSource(file, frames, stream.toLong(), channels, aacEncoding)

        fun mp3(file: File, frames: Long, channels: Int): PcmSource =
            PcmSource(file, frames, 0, channels, mp3Encoding)

        fun fromJson(source: JSONObject): PcmSource {
            val file = File(source.getString("pcmPath"))
            val layout = source.optJSONArray("pcmLayout") ?: return PcmSource(file, 0)
            return PcmSource(file, layout.getLong(0), layout.getLong(1), layout.getInt(2), layout.getInt(3))
        }
    }
}

class PcmReader internal constructor(private var handle: Long, private var aac: AacWindowReader? = null) : Closeable {
    fun read(frame: Long, count: Int, output: FloatArray) {
        val compressed = aac
        if (compressed != null) {
            compressed.read(frame, count, output)
        } else {
            check(handle != 0L) { "This source reader is closed." }
            NativeAudio.readPcm(handle, frame, count, output)
        }
    }

    internal fun measure(peaks: FloatArray, progress: NativeAudio.Progress) {
        check(handle != 0L) { "This source reader is closed." }
        NativeAudio.measurePcm(handle, peaks, progress)
    }

    override fun close() {
        aac?.close()
        aac = null
        if (handle != 0L) {
            NativeAudio.closePcm(handle)
            handle = 0
        }
    }
}
