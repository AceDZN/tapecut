package com.tapecut.audio

import android.media.AudioFormat
import android.media.MediaCodec
import android.media.MediaExtractor
import android.media.MediaFormat
import android.os.Build
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.CancellationException
import kotlin.math.abs
import kotlin.math.roundToLong
import kotlin.math.roundToInt

data class PreparedSource(
    val frames: Long,
    val peaks: List<Float>,
    val channels: Int,
    val streamIndex: Int,
    val originalSampleRate: Int,
    val codec: String,
    val previewFrames: Long? = null,
    val previewAccess: String? = null,
)

internal object AudioDecoder {
    private const val peakBins = 256
    private const val chunkBytes = 64 * 1024
    private const val freeSpaceReserve = 32L * 1024 * 1024
    private const val codecWaitUs = 10_000L
    private const val codecStallMs = 15_000L

    private const val durationSeconds = 2 * 60 * 60
    private const val decoderPadding = 2048
    private const val durationMessage = "Choose an audio source up to two hours long."
    private const val durationLimitUs = durationSeconds * 1_000_000L + 256_000L

    private data class Pcm(val rate: Int, val channels: Int, val encoding: Int)
    private data class Wav(val pcm: Pcm, val offset: Long, val bytes: Long, val blockAlign: Int)
    private data class Decoded(val pcm: Pcm, val streamIndex: Int, val originalRate: Int,
        val codec: String, val presentationFrames: Long? = null)

    fun prepare(source: File, cache: File, streamIndex: Int?, checkCancelled: () -> Unit,
        previewProgress: (Double) -> Unit, reclaimSpace: (Long) -> Unit, decodeProgress: (Double) -> Unit): PreparedSource {
        checkCancelled()
        require(streamIndex == null || streamIndex >= 0) { "Invalid audio track index." }
        val directory = cache.parentFile ?: error("The preview folder is unavailable.")
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
            throw IOException("The preview folder is unavailable.")
        }
        val decoded = File.createTempFile("decoded-", ".f32.part", directory)
        val staged = File.createTempFile("prepared-", ".f32.part", directory)
        try {
            val track = FloatPcmWriter(decoded, checkCancelled, reclaimSpace).use { writer ->
                decodeWav(source, writer, streamIndex, decodeProgress)
                    ?: decodeMedia(source, writer, streamIndex, checkCancelled, decodeProgress)
            }
            checkCancelled()
            val pcm = track.pcm
            val frameBytes = 4 * pcm.channels
            var inputFrames = decoded.length() / frameBytes
            val presented = track.presentationFrames
            // A container can end inside the final AAC access unit. The codec
            // handles declared gapless delay/padding, but may return that unit
            // in full when the extractor supplies no final trim.
            if (presented != null && inputFrames - presented in 1..decoderPadding) {
                RandomAccessFile(decoded, "rw").use { it.setLength(presented * frameBytes) }
                inputFrames = presented
            }
            val outputFrames = (inputFrames * projectRate + pcm.rate / 2) / pcm.rate
            require(inputFrames > 0 && outputFrames > 0) { "The source has no playable audio." }
            require(inputFrames <= pcm.rate * durationSeconds.toLong()) { durationMessage }
            if (pcm.rate == projectRate && pcm.channels == 2) {
                // Already in the mixer format. Keep this file instead of staging a second complete copy.
                check(decoded.renameTo(cache)) { "Could not save the audio preview." }
                return PreparedSource(outputFrames, emptyList(), pcm.channels, track.streamIndex,
                    track.originalRate, track.codec)
            }
            val outputBytes = outputFrames * 8
            if (directory.usableSpace - freeSpaceReserve < outputBytes) reclaimSpace(outputBytes)
            require(directory.usableSpace - freeSpaceReserve >= outputBytes) {
                "There isn’t enough space for this audio preview."
            }
            val peaks = FloatArray(minOf(peakBins.toLong(), outputFrames).toInt())
            val frames = NativeAudio.resample(decoded.absolutePath, staged.absolutePath, pcm.rate, pcm.channels, peaks) { progress ->
                checkCancelled()
                if (Thread.currentThread().isInterrupted) throw IOException("Audio preparation was cancelled.")
                previewProgress(progress)
            }
            checkCancelled()
            previewProgress(1.0)
            if (!staged.renameTo(cache)) throw IOException("Could not save the audio preview.")
            return PreparedSource(frames, peaks.map { it.coerceIn(0f, 1f) }, pcm.channels,
                track.streamIndex, track.originalRate, track.codec)
        } finally {
            decoded.delete()
            staged.delete()
        }
    }

    fun prepareSeekableMp3(source: File, requested: Int?, expectedFrames: Long?,
        checkCancelled: () -> Unit): PreparedSource? {
        if (requested != null && requested != 0) return null
        checkCancelled()
        if (!hasMp3Header(source)) return null
        val layout = NativeAudio.inspectMp3(source.absolutePath)
        checkCancelled()
        if (layout == null) return null
        if (layout[2] != 44_100L && layout[2] != 48_000L) return null
        val frames = layout[0]
        require(frames in 1..projectRate * durationSeconds.toLong()) { durationMessage }
        if (expectedFrames != null && frames != expectedFrames) return null
        return PreparedSource(frames, emptyList(), layout[1].toInt(), 0, layout[2].toInt(),
            MediaFormat.MIMETYPE_AUDIO_MPEG, minOf(frames, 4096), "mp3-seek")
    }

    private fun hasMp3Header(source: File): Boolean = source.inputStream().use { input ->
        val first = input.read()
        val second = input.read()
        (first == 'I'.code && second == 'D'.code && input.read() == '3'.code) ||
            (first == 0xff && second >= 0 && second and 0xe6 == 0xe2)
    }

    fun prepareSeekableAac(source: File, requested: Int?, checkCancelled: () -> Unit,
        previewProgress: (Double) -> Unit): PreparedSource? {
        if (Build.VERSION.SDK_INT < 36) return null
        checkCancelled()
        try {
            AacPageReader.create(source, requested)?.use { reader ->
                val layout = reader.layout
                if (layout.frames < projectRate * 30L || reader.codecName != "c2.android.aac.decoder" ||
                    reader.trackId < 0 || !Mp4AacEdits.supported(source, reader.trackId, layout)) return null
                val previewFrames = minOf(layout.frames, aacPageFrames.toLong())
                val samples = FloatArray(previewFrames.toInt() * 2)
                previewProgress(0.0)
                reader.read(0, previewFrames.toInt(), samples, checkCancelled)
                previewProgress(0.5)
                // A valid first page cannot prove that the reported timeline end is seekable.
                reader.read(layout.frames - 4096, 4096, samples, checkCancelled)
                checkCancelled()
                previewProgress(1.0)
                return PreparedSource(layout.frames, emptyList(), layout.channels, layout.streamIndex,
                    projectRate, MediaFormat.MIMETYPE_AUDIO_AAC, previewFrames, "aac-seek")
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Unsupported edit lists and device decoders keep the complete native decoder.
            checkCancelled()
        }
        return null
    }

    fun measureOverview(source: PcmSource, partial: (List<Float>, Long) -> Unit,
        checks: () -> Unit): List<Float> {
        val count = minOf(peakBins.toLong(), source.frames).toInt()
        val peaks = FloatArray(count)
        var publishedBins = 0
        var nextUpdate = 0L
        fun publish(complete: Int) {
            val now = android.os.SystemClock.elapsedRealtime()
            if (complete in (publishedBins + 1) until count && now >= nextUpdate) {
                partial(peaks.take(complete).map { it.coerceIn(0f, 1f) },
                    (complete * source.frames + count - 1) / count)
                publishedBins = complete
                nextUpdate = now + 1500
            }
        }
        // Sub-second clips are inexpensive to measure on the project clock.
        // This also keeps very short 44.1 kHz inputs from having fewer
        // decoded samples than the number of requested waveform bins.
        if (source.isSeekableMp3 && source.frames >= projectRate) {
            NativeAudio.measureMp3(source.file.absolutePath, peaks) { progress ->
                checks()
                publish((progress * count).roundToInt())
            }
        } else if (source.isSeekableAac) {
            // Larger sequential windows amortize the extractor seek, codec flush
            // and warmup required by each independently decoded range.
            val chunk = aacPageFrames * 4
            val samples = FloatArray(chunk * 2)
            requireNotNull(AacPageReader.create(source.file, source.byteOffset.toInt())).use { reader ->
                var cursor = 0L
                var bin = 0
                var nextBin = (source.frames + count - 1) / count
                while (cursor < source.frames) {
                    checks()
                    val frames = minOf(chunk.toLong(), source.frames - cursor).toInt()
                    reader.read(cursor, frames, samples, checks)
                    for (frame in 0 until frames) {
                        if (cursor + frame == nextBin) {
                            bin++
                            nextBin = ((bin + 1) * source.frames + count - 1) / count
                        }
                        val peak = maxOf(abs(samples[frame * 2]), abs(samples[frame * 2 + 1]))
                        peaks[bin] = maxOf(peaks[bin], peak)
                    }
                    cursor += frames
                    publish(bin)
                }
            }
        } else {
            source.open().use { reader ->
                reader.measure(peaks) { progress ->
                    checks()
                    val processed = (progress * source.frames).roundToLong()
                    publish((processed * count / source.frames).toInt())
                }
            }
        }
        return peaks.map { it.coerceIn(0f, 1f) }
    }

    fun directSource(source: File, requested: Int?): PcmSource? {
        val wav = RandomAccessFile(source, "r").use { readWav(it, requested) } ?: return null
        if (wav.pcm.rate != projectRate) return null
        val encoding = when (wav.pcm.encoding) {
            AudioFormat.ENCODING_PCM_FLOAT -> 0
            AudioFormat.ENCODING_PCM_16BIT -> 1
            AudioFormat.ENCODING_PCM_24BIT_PACKED -> 2
            AudioFormat.ENCODING_PCM_32BIT -> 3
            else -> return null
        }
        return PcmSource(source, wav.bytes / wav.blockAlign, wav.offset, wav.pcm.channels, encoding)
    }

    fun prepareDirect(source: PcmSource): PreparedSource =
        PreparedSource(source.frames, emptyList(), source.channels, 0, projectRate, MediaFormat.MIMETYPE_AUDIO_RAW)

    private fun readWav(input: RandomAccessFile, requested: Int?): Wav? {
        if (input.length() < 12 || input.readInt() != 0x52494646) return null // RIFF
        val riffEnd = readUnsignedInt(input) + 8
        if (input.readInt() != 0x57415645) return null // WAVE
        require(requested == null || requested == 0) { "The requested audio track is missing." }
        require(riffEnd in 12..input.length()) { "The WAV file is incomplete." }
        var pcm: Pcm? = null
        var dataStart = 0L
        var dataSize = 0L
        var blockAlign = 0
        while (input.filePointer + 8 <= riffEnd) {
            val tag = input.readInt()
            val length = readUnsignedInt(input)
            val start = input.filePointer
            require(length <= riffEnd - start) { "The WAV file contains a truncated chunk." }
            when (tag) {
                0x666d7420 -> { // fmt
                    require(pcm == null && length >= 16) { "This WAV file has an invalid format header." }
                    val format = readUnsignedShort(input)
                    val channels = readUnsignedShort(input)
                    val rate = readUnsignedInt(input).toInt()
                    readUnsignedInt(input) // average bytes per second
                    blockAlign = readUnsignedShort(input)
                    val bits = readUnsignedShort(input)
                    val subFormat = if (format == 0xfffe) readExtensibleFormat(input, length, bits) else format
                    val encoding = when {
                        subFormat == 1 && bits == 16 -> AudioFormat.ENCODING_PCM_16BIT
                        subFormat == 1 && bits == 24 -> AudioFormat.ENCODING_PCM_24BIT_PACKED
                        subFormat == 1 && bits == 32 -> AudioFormat.ENCODING_PCM_32BIT
                        subFormat == 3 && bits == 32 -> AudioFormat.ENCODING_PCM_FLOAT
                        else -> throw IOException("This WAV format is unsupported. Choose a mono or stereo PCM WAV.")
                    }
                    require(blockAlign > 0 && blockAlign == channels * (bits / 8)) {
                        "This WAV file has an invalid frame size."
                    }
                    pcm = Pcm(rate, channels, encoding).validated()
                }
                0x64617461 -> { // data
                    if (dataStart == 0L) {
                        dataStart = start
                        dataSize = length
                    }
                }
            }
            if (pcm != null && dataStart != 0L) break
            input.seek(start + length + (length and 1L))
        }
        val format = pcm ?: throw IOException("This WAV file is missing its format header.")
        require(dataSize > 0 && dataSize % blockAlign == 0L) { "The WAV file has incomplete audio frames." }

        require(dataSize / blockAlign <= format.rate * durationSeconds.toLong()) { durationMessage }
        return Wav(format, dataStart, dataSize, blockAlign)
    }

    private fun decodeWav(source: File, writer: FloatPcmWriter, requested: Int?, decodeProgress: (Double) -> Unit): Decoded? {
        RandomAccessFile(source, "r").use { input ->
            val wav = readWav(input, requested) ?: return null
            val bytes = ByteArray(chunkBytes / wav.blockAlign * wav.blockAlign)
            val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            input.seek(wav.offset)
            var remaining = wav.bytes
            while (remaining > 0) {
                val count = minOf(remaining, bytes.size.toLong()).toInt()
                input.readFully(bytes, 0, count)
                buffer.clear()
                buffer.limit(count)
                writer.write(buffer, wav.pcm)
                remaining -= count
                decodeProgress(1.0 - remaining.toDouble() / wav.bytes)
            }
            return Decoded(wav.pcm, 0, wav.pcm.rate, MediaFormat.MIMETYPE_AUDIO_RAW)
        }
    }

    private fun readExtensibleFormat(input: RandomAccessFile, length: Long, bits: Int): Int {
        require(length >= 40 && readUnsignedShort(input) >= 22 && readUnsignedShort(input) == bits) {
            "This extended WAV encoding is unsupported."
        }
        readUnsignedInt(input) // channel layout mask
        val format = readUnsignedInt(input).toInt()
        require(input.readLong() == 0x00001000800000aaL && input.readInt() == 0x00389b71) {
            "This extended WAV encoding is unsupported."
        }
        return format
    }

    private fun readUnsignedShort(input: RandomAccessFile): Int =
        java.lang.Short.reverseBytes(input.readShort()).toInt() and 0xffff

    private fun readUnsignedInt(input: RandomAccessFile): Long =
        Integer.reverseBytes(input.readInt()).toLong() and 0xffffffffL

    private fun decodeMedia(source: File, writer: FloatPcmWriter, requested: Int?,
        checkCancelled: () -> Unit, decodeProgress: (Double) -> Unit): Decoded {
        val extractor = MediaExtractor()
        try {
            extractor.setDataSource(source.absolutePath)
            val audioTracks = (0 until extractor.trackCount).filter { index ->
                extractor.getTrackFormat(index).getString(MediaFormat.KEY_MIME)?.startsWith("audio/") == true
            }
            if (audioTracks.isEmpty()) throw IOException("This file has no audio track. Choose another file.")

            require(requested == null || requested in audioTracks) { "The requested audio track is missing." }
            var selected: Pair<Int, MediaCodec>? = null
            var longTrack = false
            for (track in audioTracks) {
                checkCancelled()
                if (requested != null && requested != track) continue
                val format = extractor.getTrackFormat(track)
                val channels = format.intOr(MediaFormat.KEY_CHANNEL_COUNT, 0)
                if (channels !in 1..2) continue
                val rate = format.intOr(MediaFormat.KEY_SAMPLE_RATE, 0)
                if (rate !in 8_000..384_000) continue
                val duration = format.longOr(MediaFormat.KEY_DURATION, 0)
                if (duration > durationLimitUs) {
                    longTrack = true
                    continue
                }
                val mime = format.getString(MediaFormat.KEY_MIME) ?: continue
                val codec = try {
                    MediaCodec.createDecoderByType(mime)
                } catch (_: IOException) {
                    continue
                } catch (_: IllegalArgumentException) {
                    continue
                }
                try {
                    codec.configure(format, null, null, 0)
                    codec.start()
                    selected = track to codec
                    break
                } catch (_: IllegalArgumentException) {
                    codec.release()
                } catch (_: IllegalStateException) {
                    codec.release()
                }
            }
            val (track, codec) = selected ?: throw IOException(if (longTrack) durationMessage else
                "TapeCut cannot decode this audio track. Choose mono or stereo audio in a supported format.")
            try {
                extractor.selectTrack(track)
                val format = extractor.getTrackFormat(track)
                val duration = format.longOr(MediaFormat.KEY_DURATION, 0)
                val pcm = drainDecoder(extractor, codec, writer, checkCancelled) { timeUs ->
                    if (duration > 0) decodeProgress((timeUs.toDouble() / duration).coerceIn(0.0, 1.0))
                }
                val mime = checkNotNull(format.getString(MediaFormat.KEY_MIME))
                val isContainerAac = mime == MediaFormat.MIMETYPE_AUDIO_AAC && hasMovieHeader(source)
                val frames = if (isContainerAac && duration in 1..durationLimitUs)
                    (duration * pcm.rate + 500_000) / 1_000_000 else 0L
                return Decoded(pcm, track, format.getInteger(MediaFormat.KEY_SAMPLE_RATE), mime,
                    frames.takeIf { it > 0 })
            } finally {
                codec.release()
            }
        } finally {
            extractor.release()
        }
    }

    fun hasMovieHeader(source: File): Boolean {
        RandomAccessFile(source, "r").use { file ->
            val length = file.length()
            // Inspect bounded top-level ISO BMFF headers. Raw AAC/ADTS can
            // report an estimated duration, so never use it to trim.
            repeat(8) {
                val start = file.filePointer
                if (length - start < 8) return false
                val atomSize = readUnsignedInt(file)
                when (file.readInt()) {
                    0x66747970, 0x6d6f6f76 -> return true // ftyp or moov
                    0x66726565, 0x77696465, 0x736b6970 -> { // free, wide, skip
                        if (atomSize !in 8..(length - start)) return false
                        file.seek(start + atomSize)
                    }
                    else -> return false
                }
            }
        }
        return false
    }

    private fun drainDecoder(extractor: MediaExtractor, codec: MediaCodec, writer: FloatPcmWriter,
        checkCancelled: () -> Unit, delivered: (Long) -> Unit): Pcm {
        val info = MediaCodec.BufferInfo()
        var outputFormat: Pcm? = null
        var inputEnded = false
        var outputEnded = false
        var lastActivity = android.os.SystemClock.elapsedRealtime()
        while (!outputEnded) {
            checkCancelled()
            if (Thread.currentThread().isInterrupted) throw IOException("Audio preparation was cancelled.")
            // Keep the decoder fed without blocking output drainage on an unavailable input slot.
            var queued = 0
            while (!inputEnded && queued < 8) {
                val inputIndex = codec.dequeueInputBuffer(0)
                if (inputIndex < 0) break
                val buffer = requireNotNull(codec.getInputBuffer(inputIndex))
                buffer.clear()
                val read = extractor.readSampleData(buffer, 0)
                if (read < 0) {
                    codec.queueInputBuffer(inputIndex, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
                    inputEnded = true
                } else {
                    require(extractor.sampleFlags and MediaExtractor.SAMPLE_FLAG_ENCRYPTED == 0) {
                        "This track is protected. Choose an unprotected audio file."
                    }
                    require(read <= buffer.capacity()) { "This audio packet is larger than the decoder supports." }
                    codec.queueInputBuffer(inputIndex, 0, read, extractor.sampleTime.coerceAtLeast(0), 0)
                    extractor.advance()
                }
                queued++
                lastActivity = android.os.SystemClock.elapsedRealtime()
            }

            val outputIndex = codec.dequeueOutputBuffer(info, if (queued == 0) codecWaitUs else 0)
            if (outputIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val next = codec.outputFormat.toPcm()
                require(outputFormat == null || outputFormat == next || writer.frames == 0L) {
                    "This track changes its audio format midstream."
                }
                outputFormat = next
                lastActivity = android.os.SystemClock.elapsedRealtime()
            } else if (outputIndex >= 0) {
                try {
                    if (info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0) {
                        val format = outputFormat ?: codec.outputFormat.toPcm().also { outputFormat = it }
                        val buffer = requireNotNull(codec.getOutputBuffer(outputIndex))
                            .order(ByteOrder.LITTLE_ENDIAN)
                        require(info.offset >= 0 && info.size <= buffer.capacity() - info.offset) {
                            "The audio decoder returned an invalid packet."
                        }
                        buffer.limit(info.offset + info.size)
                        buffer.position(info.offset)
                        writer.write(buffer, format)
                        delivered(info.presentationTimeUs)
                    }
                    outputEnded = info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0
                } finally {
                    codec.releaseOutputBuffer(outputIndex, false)
                }
                lastActivity = android.os.SystemClock.elapsedRealtime()
            }
            if (android.os.SystemClock.elapsedRealtime() - lastActivity >= codecStallMs) {
                throw IOException("The audio decoder stopped responding. Choose another file.")
            }
        }
        return outputFormat ?: throw IOException("This file has no decodable audio.")
    }

    private fun MediaFormat.intOr(key: String, default: Int): Int = if (containsKey(key)) getInteger(key) else default

    private fun MediaFormat.longOr(key: String, default: Long): Long = if (containsKey(key)) getLong(key) else default

    private fun MediaFormat.toPcm(): Pcm =
        Pcm(getInteger(MediaFormat.KEY_SAMPLE_RATE), getInteger(MediaFormat.KEY_CHANNEL_COUNT),
            intOr(MediaFormat.KEY_PCM_ENCODING, AudioFormat.ENCODING_PCM_16BIT)).validated()

    private fun Pcm.validated(): Pcm {
        require(channels in 1..2) { "Choose mono or stereo audio. This channel layout is unsupported." }
        require(rate in 8_000..384_000) { "This audio sample rate is unsupported." }
        return this
    }

    private class FloatPcmWriter(private val file: File, private val checkCancelled: () -> Unit,
        private val reclaimSpace: (Long) -> Unit) : Closeable {
        private val sink = file.outputStream().buffered(chunkBytes)
        private val bytes = ByteArray(chunkBytes)
        private val output = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        private var untilSpaceCheck = 0L
        var frames = 0L
            private set

        fun write(input: ByteBuffer, format: Pcm) {
            val encoding = format.encoding
            val inputBytes = when (encoding) {
                AudioFormat.ENCODING_PCM_8BIT -> 1
                AudioFormat.ENCODING_PCM_16BIT -> 2
                AudioFormat.ENCODING_PCM_24BIT_PACKED -> 3
                AudioFormat.ENCODING_PCM_32BIT, AudioFormat.ENCODING_PCM_FLOAT -> 4
                else -> throw IOException("The decoder returned unsupported PCM audio.")
            }
            val inputFrameBytes = inputBytes * format.channels
            require(input.remaining() % inputFrameBytes == 0) { "The audio decoder returned incomplete frames." }
            frames += input.remaining() / inputFrameBytes
            require(frames <= format.rate * durationSeconds.toLong() + decoderPadding) { durationMessage }

            while (input.hasRemaining()) {
                checkCancelled()
                output.clear()
                val samples = minOf(input.remaining() / inputBytes, bytes.size / 4)
                for (i in 0 until samples) {
                    val value = when (encoding) {
                        AudioFormat.ENCODING_PCM_8BIT -> ((input.get().toInt() and 255) - 128) / 128f
                        AudioFormat.ENCODING_PCM_16BIT -> input.short / 32768f
                        AudioFormat.ENCODING_PCM_24BIT_PACKED -> {
                            val low = input.get().toInt() and 255
                            val middle = input.get().toInt() and 255
                            val high = input.get().toInt()
                            ((high shl 16) or (middle shl 8) or low) / 8388608f
                        }
                        AudioFormat.ENCODING_PCM_32BIT -> input.int / 2147483648f
                        else -> input.float
                    }
                    output.putFloat(if (value.isFinite()) value else 0f)
                }
                val count = output.position()
                untilSpaceCheck -= count
                if (untilSpaceCheck <= 0) {
                    if (Thread.currentThread().isInterrupted) throw IOException("Audio preparation was cancelled.")
                    val directory = checkNotNull(file.parentFile)
                    if (directory.usableSpace <= freeSpaceReserve + count) reclaimSpace(count.toLong())
                    require(directory.usableSpace > freeSpaceReserve + count) {
                        "There isn’t enough space to prepare this audio."
                    }
                    untilSpaceCheck = chunkBytes * 8L
                }
                sink.write(bytes, 0, count)
            }
        }

        override fun close() = sink.close()
    }
}
