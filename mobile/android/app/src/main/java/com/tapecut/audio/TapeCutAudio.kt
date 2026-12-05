package com.tapecut.audio

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioTrack
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import androidx.core.content.ContextCompat
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min

internal const val projectRate = 48_000
private const val channels = 2
private const val playbackBlock = 256
private const val planRamp = 240

data class PlaybackState(val playing: Boolean, val frame: Long, val peak: Float = 0f, val error: String? = null,
    val trackPeaks: Map<String, Float> = emptyMap(), val monotonicMs: Long = SystemClock.elapsedRealtime(),
    val stereoPeak: List<Float> = emptyList(), val trackStereoPeaks: Map<String, List<Float>> = emptyMap(),
    val projectRevision: Long? = null, val looping: Boolean = false)

internal class PlaybackFocusUnavailable :
    IOException("Audio focus is unavailable. Return to TapeCut and try playback again.")

class TapeCutAudio(context: Context) : Closeable {
    private val appContext = context.applicationContext
    private val audioManager = appContext.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder()
        .setUsage(AudioAttributes.USAGE_MEDIA)
        .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
        .build()
    private val executor = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "TapeCut audio output")
    }
    private val mainHandler = Handler(Looper.getMainLooper())
    private val lock = Any()

    @Volatile private var transport = PlaybackState(false, 0)
    data class OutputHealth(val backend: String, val underruns: Int?, val framesWritten: Long)
    @Volatile var outputHealth: OutputHealth? = null
        private set
    private var active: Playback? = null
    private var closed = false
    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) synchronized(lock) {
                pauseLocked("Headphones disconnected. Playback paused.")
            }
        }
    }

    init {
        ContextCompat.registerReceiver(appContext, noisy,
            IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY), ContextCompat.RECEIVER_EXPORTED)
    }

    @JvmOverloads
    fun prepare(source: File, pcm: File, streamIndex: Int? = null, checkCancelled: () -> Unit = {},
        previewProgress: (Double) -> Unit = {}, reclaimSpace: (Long) -> Unit = {},
        decodeProgress: (Double) -> Unit = {}): PreparedSource =
        AudioDecoder.prepare(source, pcm, streamIndex, checkCancelled, previewProgress, reclaimSpace, decodeProgress)

    @JvmOverloads
    fun play(project: org.json.JSONObject, startFrame: Long, endFrame: Long, loop: Boolean,
        positionOffset: Long = 0L, loopStartFrame: Long = startFrame, retainSources: () -> Closeable? = { null }) {
        require(startFrame >= 0 && endFrame > startFrame && loopStartFrame in 0..startFrame
            && positionOffset >= 0 && endFrame <= Long.MAX_VALUE - positionOffset) {
            "Choose a nonempty audio range."
        }
        val session = Playback(startFrame, endFrame, loopStartFrame, loop, positionOffset, revisionOf(project))
        val mix = Mix.fromProject(project, retainSources(), readAhead = true, cancelled = session.cancelled::get)
        synchronized(lock) {
            if (closed) {
                mix.close()
                error("The audio engine has closed.")
            }
            pauseLocked()
            try {
                val focus = audioManager.requestAudioFocus(session.focus)
                if (focus != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) {
                    throw PlaybackFocusUnavailable()
                }
                active = session
                transport = PlaybackState(true, startFrame + positionOffset, projectRevision = session.revision, looping = loop)
                executor.execute { runPlayback(session, mix) }
            } catch (failure: Exception) {
                if (active === session) pauseLocked()
                mix.close()
                throw failure
            }
        }
    }

    /**
     * Offers a new mix at the next producer block boundary. The caller should
     * use this only for arrangement playback, not for a source audition.
     */
    @JvmOverloads
    fun updatePlan(project: org.json.JSONObject, endFrame: Long, loopStartFrame: Long? = null,
        retainSources: () -> Closeable? = { null }, looping: Boolean? = null): Boolean {
        val session = synchronized(lock) { active } ?: return false
        val replacement = Mix.fromProject(project, retainSources(), readAhead = true, cancelled = session.cancelled::get)
        synchronized(lock) {
            if (active !== session || session.cancelled.get()) {
                replacement.close()
                return false
            }
            session.pending?.mix?.close()
            session.pending = Update(replacement, endFrame, loopStartFrame, revisionOf(project), looping)
            return true
        }
    }

    fun pause(): Long = synchronized(lock) {
        pauseLocked()
        transport.frame
    }

    fun state(): PlaybackState = transport

    fun render(plan: org.json.JSONObject, startFrame: Long, endFrame: Long, normalize: Boolean,
        dest: File, ceilingDb: Double = -1.0, checkpointPath: File? = null, checkpointKey: String? = null,
        onProgress: (Double) -> Unit = {}): Double {
        require(startFrame >= 0 && endFrame > startFrame && endFrame - startFrame <= (0xffffffffL - 36) / 4) {
            "Choose a nonempty range within the WAV file size limit."
        }
        val directory = dest.parentFile ?: error("The export folder is unavailable.")
        if (!directory.isDirectory && !directory.mkdirs() && !directory.isDirectory) {
            throw IOException("The export folder is unavailable.")
        }
        require((checkpointPath == null) == (checkpointKey == null)) { "Missing export checkpoint identity." }
        val staged = checkpointPath?.let { File(it.absolutePath + ".pcm.part") }
            ?: File.createTempFile("render-", ".wav.part", directory)
        val needed = (44 + (endFrame - startFrame) * 4 - staged.length()).coerceAtLeast(0)
        require(directory.usableSpace >= 32L * 1024 * 1024 + needed) {
            "There isn’t enough storage to export this range."
        }
        try {
            val gain = Mix.fromProject(plan).use { mix ->
                NativeAudio.render(mix.handle, startFrame, endFrame, normalize, ceilingDb,
                    staged.absolutePath, checkpointPath?.absolutePath, checkpointKey, NativeAudio.Progress(onProgress))
            }
            onProgress(1.0)
            if (!staged.renameTo(dest)) throw IOException("The rendered audio could not be saved.")
            checkpointPath?.delete()
            return gain
        } finally {
            // The job owner distinguishes a system interruption from a user cancellation.
            if (checkpointPath == null) staged.delete()
        }
    }

    // Preserve the original JVM call site for clients that do not keep export checkpoints.
    fun render(plan: org.json.JSONObject, startFrame: Long, endFrame: Long, normalize: Boolean,
        dest: File, ceilingDb: Double, onProgress: (Double) -> Unit): Double =
        render(plan, startFrame, endFrame, normalize, dest, ceilingDb, null, null, onProgress)

    fun checkpointFrames(checkpointPath: File, checkpointKey: String): Long? =
        NativeAudio.checkpointFrames(checkpointPath.absolutePath, checkpointKey).takeIf { it >= 0 }

    override fun close() {
        synchronized(lock) {
            if (closed) return
            closed = true
            pauseLocked()
            executor.shutdown()
        }
        appContext.unregisterReceiver(noisy)
    }

    private inner class Playback(
        val start: Long,
        val end: Long,
        val loopStart: Long,
        val loop: Boolean,
        val positionOffset: Long,
        val revision: Long?,
    ) {
        val cancelled = AtomicBoolean()
        var pending: Update? = null
        val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(attributes)
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change ->
                if (change < 0) synchronized(lock) {
                    if (active === this) pauseLocked("Playback paused for another app. Tap Play to resume.")
                }
            }, mainHandler)
            .build()
    }

    private data class Update(
        val mix: Mix, val end: Long, val loopStart: Long?, val revision: Long?, val looping: Boolean?,
    )

    private fun revisionOf(project: org.json.JSONObject) =
        project.optLong("revision", -1).takeIf { it >= 0 }

    private data class Written(
        val sampleStart: Long,
        val sampleEnd: Long,
        val projectStart: Long,
        val peak: Float,
        val revision: Long?,
        val looping: Boolean,
        val meters: MeterSnapshot,
    )

    private data class MeterSnapshot(
        val master: List<Float> = emptyList(),
        val tracks: Map<String, Float> = emptyMap(),
        val stereoTracks: Map<String, List<Float>> = emptyMap(),
    )

    private fun pauseLocked(reason: String? = null) {
        val session = active ?: return
        session.cancelled.set(true)
        session.pending?.mix?.close()
        session.pending = null
        active = null
        transport = transport.copy(playing = false, peak = 0f, trackPeaks = emptyMap(), stereoPeak = emptyList(), trackStereoPeaks = emptyMap(), error = reason ?: transport.error)
        audioManager.abandonAudioFocusRequest(session.focus)
    }

    private fun runPlayback(session: Playback, initial: Mix) {
        Process.setThreadPriority(Process.THREAD_PRIORITY_AUDIO)
        var mix = initial
        var retired: Mix? = null
        try {
            if (session.cancelled.get()) return
            // Fetch every active voice's first source window before starting a timed device stream.
            val frames = min(playbackBlock.toLong(), session.end - session.start).toInt()
            NativeAudio.mix(mix.handle, session.start, session.end, session.start, frames, FloatArray(frames * channels))
            if (session.cancelled.get()) return
            openSink().use { sink ->
                var endFrame = session.end
                var loopStart = session.loopStart
                var looping = session.loop
                var revision = session.revision
                var cutIn = session.start
                var cursor = session.start
                var framesWritten = 0L
                var nextHealth = 0L
                val history = ArrayDeque<Written>()
                val output = FloatArray(playbackBlock * channels)
                val oldOutput = FloatArray(playbackBlock * channels)
                var stereoPeaks = FloatArray(mix.trackIds.size * channels)
                var meterPeaks = FloatArray(mix.trackIds.size * channels)
                var meters = MeterSnapshot()
                val masterHold = FloatArray(channels)
                var lastMeterTime = 0L
                var presented = 0L
                var previous = transport.frame
                val streamOrigin = sink.presented().coerceAtLeast(0)
                fun publish() {
                    val now = SystemClock.elapsedRealtime()
                    if (now >= nextHealth) {
                        outputHealth = OutputHealth(sink.backend, sink.underruns().takeIf { it >= 0 }, framesWritten)
                        nextHealth = now + 500
                    }
                    presented = (sink.presented() - streamOrigin).coerceIn(presented, framesWritten)
                    while (history.size > 1 && history.first().sampleEnd <= presented) history.removeFirst()
                    val head = history.firstOrNull() ?: return
                    if (presented < head.sampleStart) return
                    val position = (presented - head.sampleStart).coerceIn(0, head.sampleEnd - head.sampleStart)
                    previous = head.projectStart + position + session.positionOffset
                    synchronized(lock) {
                        if (active === session) transport = PlaybackState(
                            true, previous, head.peak.coerceIn(0f, 1f), trackPeaks = head.meters.tracks,
                            stereoPeak = head.meters.master, trackStereoPeaks = head.meters.stereoTracks,
                            projectRevision = head.revision, looping = head.looping,
                        )
                    }
                }

                while (!session.cancelled.get()) {
                    val update = synchronized(lock) {
                        session.pending.also { session.pending = null }
                    }
                    val oldEnd = endFrame
                    val oldCut = cutIn
                    if (update != null) {
                        retired = mix
                        mix = update.mix
                        stereoPeaks = FloatArray(mix.trackIds.size * channels)
                        meterPeaks = FloatArray(mix.trackIds.size * channels)
                        masterHold.fill(0f)
                        lastMeterTime = 0
                        endFrame = update.end
                        loopStart = update.loopStart ?: loopStart
                        looping = update.looping ?: looping
                        revision = update.revision
                    }
                    if (cursor >= endFrame) {
                        if (!looping || loopStart !in 0..<endFrame) break
                        cursor = loopStart
                        cutIn = loopStart
                    }
                    val count = min(playbackBlock.toLong(), endFrame - cursor).toInt()
                    NativeAudio.mix(mix.handle, cutIn, endFrame, cursor, count, output, stereoPeaks)
                    for (i in meterPeaks.indices) meterPeaks[i] = maxOf(meterPeaks[i], stereoPeaks[i])
                    retired?.let { old ->
                        val fade = min(planRamp, count)
                        oldOutput.fill(0f)
                        if (cursor in oldCut..<oldEnd) {
                            val oldCount = min(fade.toLong(), oldEnd - cursor).toInt()
                            NativeAudio.mix(old.handle, oldCut, oldEnd, cursor, oldCount, oldOutput)
                        }
                        for (i in 0 until fade) {
                            val ratio = (i + 1f) / fade
                            for (channel in 0 until channels) {
                                val sample = i * channels + channel
                                output[sample] = oldOutput[sample] * (1 - ratio) + output[sample] * ratio
                            }
                        }
                        old.close()
                        retired = null
                    }
                    var peak = 0f
                    for (i in 0 until count) {
                        for (channel in 0 until channels) {
                            val magnitude = kotlin.math.abs(output[i * channels + channel])
                            peak = maxOf(peak, magnitude)
                            masterHold[channel] = maxOf(masterHold[channel], magnitude)
                        }
                    }
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastMeterTime >= 50) {
                        val stereoMeters = mix.trackIds.withIndex().associate { (index, id) ->
                            id to listOf(meterPeaks[index * channels], meterPeaks[index * channels + 1])
                        }
                        meters = MeterSnapshot(masterHold.toList(),
                            stereoMeters.mapValues { (_, value) -> maxOf(value[0], value[1]).coerceAtMost(1f) }, stereoMeters)
                        masterHold.fill(0f)
                        meterPeaks.fill(0f)
                        lastMeterTime = now
                    }
                    var offset = 0
                    var lastWrite = SystemClock.elapsedRealtime()
                    while (offset < count && !session.cancelled.get()) {
                        val written = sink.write(output, offset, count - offset)
                        if (written < 0) throw IOException("Audio output was disconnected. Tap play to resume.")
                        if (written > 0) {
                            history.addLast(Written(framesWritten, framesWritten + written, cursor + offset,
                                peak, revision, looping, meters))
                            offset += written
                            framesWritten += written
                            lastWrite = SystemClock.elapsedRealtime()
                        }
                        publish()
                        if (SystemClock.elapsedRealtime() - lastWrite > 500 || history.size > 4096) {
                            throw IOException("Audio output stopped responding. Tap play to resume.")
                        }
                        if (written == 0) Thread.sleep(2)
                    }
                    cursor += count
                }

                if (!session.cancelled.get()) {
                    val deadline = SystemClock.elapsedRealtime() + 700
                    while (!session.cancelled.get() && presented < framesWritten &&
                        SystemClock.elapsedRealtime() < deadline) {
                        publish()
                        if (presented < framesWritten) Thread.sleep(5)
                    }
                    synchronized(lock) {
                        if (active === session) transport = PlaybackState(false, previous)
                    }
                }
            }
        } catch (failure: Exception) {
            synchronized(lock) {
                if (active === session) transport = transport.copy(
                    playing = false, peak = 0f, error = failure.message ?: "Audio output could not start.")
            }
        } finally {
            retired?.close()
            mix.close()
            synchronized(lock) { if (active === session) pauseLocked() }
        }
    }

    private interface Sink : Closeable {
        val backend: String
        fun underruns(): Int
        fun write(buffer: FloatArray, offset: Int, frames: Int): Int
        fun presented(): Long
    }

    private fun openSink(): Sink {
        val native = NativeAudio.openOutput()
        if (native != 0L) return object : Sink {
            override val backend = "AAudio"
            override fun underruns() = NativeAudio.outputUnderruns(native)
            override fun write(buffer: FloatArray, offset: Int, frames: Int): Int =
                NativeAudio.writeOutput(native, buffer, offset, frames)
            override fun presented(): Long = NativeAudio.readOutputFrame(native)
            override fun close() = NativeAudio.closeOutput(native)
        }

        val minimum = AudioTrack.getMinBufferSize(projectRate, AudioFormat.CHANNEL_OUT_STEREO,
            AudioFormat.ENCODING_PCM_FLOAT)
        if (minimum <= 0) throw IOException("The device has no compatible audio output.")
        val format = AudioFormat.Builder().setSampleRate(projectRate)
            .setEncoding(AudioFormat.ENCODING_PCM_FLOAT).setChannelMask(AudioFormat.CHANNEL_OUT_STEREO).build()
        val track = AudioTrack.Builder().setAudioAttributes(attributes).setAudioFormat(format)
            .setBufferSizeInBytes(maxOf(minimum, playbackBlock * channels * 4 * 4))
            .setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY)
            .setTransferMode(AudioTrack.MODE_STREAM)
            .build()
        try {
            check(track.state == AudioTrack.STATE_INITIALIZED) { "The device audio output could not be initialized." }
            track.play()
        } catch (failure: Exception) {
            track.release()
            throw failure
        }
        return object : Sink {
            override val backend = "AudioTrack"
            override fun underruns() = track.underrunCount
            override fun write(buffer: FloatArray, offset: Int, frames: Int): Int {
                val count = track.write(buffer, offset * channels, frames * channels, AudioTrack.WRITE_NON_BLOCKING)
                return if (count < 0 || count % channels != 0) -1 else count / channels
            }

            override fun presented(): Long = track.playbackHeadPosition.toLong() and 0xffffffffL

            override fun close() {
                try {
                    track.pause()
                    track.flush()
                } finally {
                    track.release()
                }
            }
        }
    }
}
