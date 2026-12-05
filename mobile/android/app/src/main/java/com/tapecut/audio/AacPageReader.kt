package com.tapecut.audio

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.SystemClock
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder

/** Seeks LC access units and discards preroll before exposing project-rate PCM. */
internal class AacPageReader private constructor(
    private val file: File,
    private var extractor: MediaExtractor,
    private var codec: MediaCodec,
    private val format: MediaFormat,
    val layout: Layout,
    val trackId: Int,
) : Closeable {
    data class Layout(
        val streamIndex: Int,
        val frames: Long,
        val channels: Int,
        val firstTimestampUs: Long,
        val delayFrames: Int,
    )

    private var started = false
    private var ended = false
    private val info = MediaCodec.BufferInfo()
    val codecName: String get() = codec.name

    @JvmOverloads
    fun read(frame: Long, frames: Int, output: FloatArray, checkCancelled: () -> Unit = {}) {
        require(frame >= 0 && frames in 1..(aacPageFrames * 4) && frames <= layout.frames - frame &&
            output.size >= frames * 2) { "The AAC read is outside the source range." }
        checkCancelled()
        val timestamp = layout.firstTimestampUs +
            (frame + layout.delayFrames - prerollFrames).coerceAtLeast(0) * 1_000_000 / projectRate
        if (timestamp <= 0) {
            // Seeking to a negative priming timestamp after EOF can leave the
            // Android MP4 extractor at EOS. A fresh extractor starts on that packet.
            if (started) {
                val head = MediaExtractor()
                try {
                    head.setDataSource(file.absolutePath)
                    head.selectTrack(layout.streamIndex)
                    check(head.sampleTime == layout.firstTimestampUs) { "The AAC priming timestamp changed." }
                } catch (failure: Exception) {
                    head.release()
                    throw failure
                }
                extractor.release()
                extractor = head
            }
        } else {
            extractor.seekTo(timestamp, MediaExtractor.SEEK_TO_PREVIOUS_SYNC)
        }
        if (ended) {
            codec.release()
            codec = newCodec(format)
            ended = false
        } else if (started) {
            codec.flush()
        }
        started = true

        val end = frame + frames
        var copiedUntil = frame
        var inputEnded = false
        var lastActivity = SystemClock.elapsedRealtime()
        while (copiedUntil < end) {
            checkCancelled()
            if (Thread.currentThread().isInterrupted) throw IOException("Audio preparation was cancelled.")
            var queued = 0
            while (!inputEnded && queued < 8) {
                val index = codec.dequeueInputBuffer(0)
                if (index < 0) break
                val input = checkNotNull(codec.getInputBuffer(index))
                input.clear()
                val size = extractor.readSampleData(input, 0)
                if (size < 0) {
                    codec.queueInputBuffer(index, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    inputEnded = true
                    ended = true
                } else {
                    check(size <= input.capacity() && extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_ENCRYPTED == 0) {
                        "The AAC track cannot be read as independent access units."
                    }
                    codec.queueInputBuffer(index, 0, size, extractor.sampleTime, 0)
                    extractor.advance()
                }
                queued++
                lastActivity = SystemClock.elapsedRealtime()
            }

            val index = codec.dequeueOutputBuffer(info, if (queued == 0) 5_000 else 0)
            if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val format = codec.outputFormat
                check(format.getInteger(MediaFormat.KEY_SAMPLE_RATE) == projectRate &&
                    format.getInteger(MediaFormat.KEY_CHANNEL_COUNT) == layout.channels &&
                    format.integer(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT) == AudioFormat.ENCODING_PCM_16BIT) {
                    "The device AAC decoder changed its output format."
                }
                lastActivity = SystemClock.elapsedRealtime()
            } else if (index >= 0) {
                try {
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                        val data = checkNotNull(codec.getOutputBuffer(index)).order(ByteOrder.LITTLE_ENDIAN)
                        val frameBytes = layout.channels * 2
                        check(info.offset >= 0 && info.size % frameBytes == 0 &&
                            info.size <= data.capacity() - info.offset) { "The AAC decoder returned an incomplete frame." }
                        val first = timestampFrames(info.presentationTimeUs - layout.firstTimestampUs) - layout.delayFrames
                        val stop = minOf(end, first + info.size / frameBytes)
                        if (stop > copiedUntil) {
                            check(first <= copiedUntil) {
                                "AAC timestamps leave a gap at frame $copiedUntil (next $first, requested $frame)."
                            }
                            data.limit(info.offset + info.size)
                            data.position(info.offset + (copiedUntil - first).toInt() * frameBytes)
                            copyStereo(data, output, (copiedUntil - frame).toInt(), (stop - copiedUntil).toInt())
                            copiedUntil = stop
                        }
                    }
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0 && copiedUntil < end) {
                        throw IOException("The AAC track ended at $copiedUntil before frame $end.")
                    }
                } finally {
                    codec.releaseOutputBuffer(index, false)
                }
                lastActivity = SystemClock.elapsedRealtime()
            }
            if (SystemClock.elapsedRealtime() - lastActivity >= 5_000) {
                throw IOException("The device AAC decoder stopped responding.")
            }
        }
    }

    private fun copyStereo(source: ByteBuffer, output: FloatArray, offset: Int, count: Int) {
        for (i in offset until offset + count) {
            val left = source.short / 32768f
            output[i * 2] = left
            output[i * 2 + 1] = if (layout.channels == 1) left else source.short / 32768f
        }
    }

    override fun close() {
        try {
            codec.release()
        } finally {
            extractor.release()
        }
    }

    companion object {
        private const val prerollFrames = 16 * 1024
        private const val maxFrames = 2 * 60 * 60 * 48_000L

        private fun timestampFrames(us: Long): Long = Math.floorDiv(us * projectRate + 500_000, 1_000_000)

        private fun MediaFormat.integer(key: String, default: Int): Int = if (containsKey(key)) getInteger(key) else default

        private fun newCodec(format: MediaFormat): MediaCodec {
            val codec = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
            try {
                codec.configure(format, null, null, 0)
                codec.start()
                return codec
            } catch (failure: Exception) {
                codec.release()
                throw failure
            }
        }

        @JvmStatic
        fun create(file: File, requested: Int?): AacPageReader? {
            if (!AudioDecoder.hasMovieHeader(file)) return null
            val extractor = MediaExtractor()
            var opened: MediaCodec? = null
            var transferred = false
            try {
                extractor.setDataSource(file.absolutePath)
                val track = requested ?: (0 until extractor.trackCount).firstOrNull { index ->
                    extractor.getTrackFormat(index).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
                } ?: return null
                if (track !in 0 until extractor.trackCount) return null
                val format = extractor.getTrackFormat(track)
                if (format.getString(MediaFormat.KEY_MIME) != MediaFormat.MIMETYPE_AUDIO_AAC ||
                    format.integer(MediaFormat.KEY_SAMPLE_RATE, 0) != projectRate) return null
                val channels = format.integer(MediaFormat.KEY_CHANNEL_COUNT, 0)
                if (channels !in 1..2 || !format.containsKey(MediaFormat.KEY_DURATION)) return null
                val config = format.getByteBuffer("csd-0")?.duplicate() ?: return null
                val aacObjectType = if (config.hasRemaining()) (config.get().toInt() and 255) shr 3 else 0
                if (aacObjectType != 2) return null
                val durationUs = format.getLong(MediaFormat.KEY_DURATION)
                if (durationUs !in 1..7_200_000_000L) return null
                val frames = timestampFrames(durationUs)
                if (frames !in 1..maxFrames) return null
                val delay = format.integer(MediaFormat.KEY_ENCODER_DELAY, 0)
                if (delay !in 0..prerollFrames) return null
                extractor.selectTrack(track)
                val first = extractor.sampleTime
                if (first !in -1_000_000..1_000_000 || first == -1L ||
                    extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_ENCRYPTED != 0) return null

                // The seek reader owns trim relative to the original track's timeline.
                // Codec-side skip would otherwise reapply priming after a seek.
                format.setInteger(MediaFormat.KEY_ENCODER_DELAY, 0)
                format.setInteger(MediaFormat.KEY_ENCODER_PADDING, 0)
                format.setInteger(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)
                opened = newCodec(format)
                transferred = true
                return AacPageReader(file, extractor, opened, format, Layout(track, frames, channels, first, delay),
                    format.integer("track-id", -1))
            } finally {
                if (!transferred) {
                    try {
                        opened?.release()
                    } finally {
                        extractor.release()
                    }
                }
            }
        }
    }
}
