package com.tapecut.audio

import androidx.annotation.Keep
import java.io.Closeable
import java.io.File
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.CancellationException
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

internal const val aacPageFrames = 96_000

internal class AacWindowReader(file: File, streamIndex: Int, private val frames: Long) : Closeable {
    private val reader = requireNotNull(AacPageReader.create(file, streamIndex)) { "The AAC preview is unavailable." }
    private val cache = FloatArray(aacPageFrames * 2)
    private var cachedStart = -1L
    private var cachedFrames = 0

    fun read(frame: Long, count: Int, output: FloatArray, cancelled: () -> Unit = {}) {
        require(frame >= 0 && count > 0 && count <= frames - frame && output.size / 2 >= count) {
            "The AAC read is outside the source range."
        }
        var cursor = frame
        var written = 0
        while (written < count) {
            cancelled()
            if (cursor !in cachedStart until cachedStart + cachedFrames) {
                val start = cursor / aacPageFrames * aacPageFrames
                val size = minOf(aacPageFrames.toLong(), frames - start).toInt()
                reader.read(start, size, cache, cancelled)
                cachedStart = start
                cachedFrames = size
            }
            val offset = (cursor - cachedStart).toInt()
            val size = minOf(count - written, cachedFrames - offset)
            cache.copyInto(output, written * 2, offset * 2, (offset + size) * 2)
            cursor += size
            written += size
        }
    }

    override fun close() = reader.close()
}

/**
 * Used only on the native mixer producer. Read-ahead shares six resident
 * pages across all adapters and runs on at most two decoder workers.
 */
internal class AacPlaybackReader(
    private val file: File,
    private val streamIndex: Int,
    private val frames: Long,
    private val readAhead: Boolean,
    private val cancelled: () -> Boolean,
) : Closeable {
    @Volatile private var closed = false

    @Keep
    fun read(frame: Long, count: Int, output: FloatArray) {
        checkOpen()
        val prefetched = if (readAhead) AacReadAhead.take(this, frame) else null
        if (prefetched != null && prefetched.size == count * 2) prefetched.copyInto(output)
        else decode(frame, count, output)
        val next = frame + count
        if (readAhead && next < frames) {
            AacReadAhead.schedule(this, next, minOf(aacPageFrames.toLong(), frames - next).toInt())
        }
    }

    fun decode(frame: Long, count: Int, output: FloatArray) {
        checkOpen()
        val decoder = requireNotNull(AacPageReader.create(file, streamIndex)) { "The AAC preview is unavailable." }
        decoder.use {
            check(it.layout.frames == frames) { "The selected AAC stream has a different duration." }
            it.read(frame, count, output, ::checkOpen)
        }
    }

    fun isOpen(): Boolean = !closed && !cancelled()

    private fun checkOpen() {
        if (!isOpen()) throw CancellationException("This AAC read was cancelled.")
    }

    override fun close() {
        closed = true
        AacReadAhead.release(this)
    }
}

private object AacReadAhead {
    private const val limit = 6
    private data class Window(val reader: AacPlaybackReader, val start: Long)

    private val guard = Any()
    private val loading = mutableSetOf<Window>()
    private val ready = LinkedHashMap<Window, FloatArray>()
    private val executor = ThreadPoolExecutor(0, 2, 5, TimeUnit.SECONDS, ArrayBlockingQueue(limit)) { task ->
        Thread({
            android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_BACKGROUND)
            task.run()
        }, "TapeCut AAC read-ahead")
    }

    fun take(reader: AacPlaybackReader, start: Long): FloatArray? =
        synchronized(guard) { ready.remove(Window(reader, start)) }

    fun schedule(reader: AacPlaybackReader, start: Long, count: Int) {
        val window = Window(reader, start)
        synchronized(guard) {
            if (!reader.isOpen() || window in ready || window in loading || loading.size >= limit) return
            if (ready.size + loading.size >= limit) ready.remove(ready.keys.first())
            loading.add(window)
        }
        try {
            executor.execute {
                var page: FloatArray? = null
                try {
                    if (reader.isOpen()) {
                        val samples = FloatArray(count * 2)
                        reader.decode(start, count, samples)
                        page = samples
                    }
                } catch (_: Exception) {
                    // The synchronous producer retries and reports a real read failure.
                } finally {
                    synchronized(guard) {
                        loading.remove(window)
                        if (page != null && reader.isOpen()) ready[window] = page
                    }
                }
            }
        } catch (_: RejectedExecutionException) {
            synchronized(guard) { loading.remove(window) }
        }
    }

    fun release(reader: AacPlaybackReader) = synchronized(guard) {
        ready.keys.removeAll { it.reader === reader }
    }
}
