package com.tapecut.audio

import com.tapecut.storage.TapeCutStorage
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.CancellationException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.max

/** Computes visible detail from the precise stereo signal used by the mixer. */
internal class WaveformTiles(private val storage: () -> TapeCutStorage) {
    private val queue = Executors.newSingleThreadExecutor()
    private val requests = ConcurrentHashMap<String, AtomicBoolean>()

    fun submit(input: JSONObject, success: (JSONObject) -> Unit, failure: (Exception) -> Unit) {
        val request = input.getString("requestId")
        require(request.isNotBlank() && request.length <= 128)
        val cancelled = AtomicBoolean(false)
        require(requests.putIfAbsent(request, cancelled) == null) { "Duplicate waveform request." }
        try {
            queue.execute {
                try {
                    success(read(input) {
                        if (cancelled.get()) throw CancellationException("Waveform request cancelled.")
                    })
                } catch (error: Exception) {
                    failure(error)
                } finally {
                    requests.remove(request, cancelled)
                }
            }
        } catch (error: Exception) {
            requests.remove(request, cancelled)
            throw error
        }
    }

    fun cancel(request: String) { requests[request]?.set(true) }

    fun close() {
        requests.values.forEach { it.set(true) }
        queue.shutdown()
    }

    private fun read(input: JSONObject, check: () -> Unit): JSONObject {
        val source = input.getString("sourceId")
        val bucket = input.getInt("bucketFrames")
        val index = input.getInt("tileIndex")
        require(index >= 0 && bucket in 16..131072 && (bucket and (bucket - 1)) == 0)
        val start = index.toLong() * bucket * 128
        return storage().withRenderSources(listOf(source), check) { sources ->
            val descriptor = sources.getValue(source)
            descriptor.open().use { pcm ->
                val end = minOf(descriptor.frames, start + bucket * 128L)
                require(start < end) { "Waveform range is outside this source." }
                val peaks = JSONArray()
                val samples = FloatArray(4096 * 2)
                var cursor = start
                var bucketEnd = minOf(end, start + bucket)
                var peak = 0f
                while (cursor < end) {
                    check()
                    val frames = minOf(end - cursor, samples.size / 2L).toInt()
                    pcm.read(cursor, frames, samples)
                    var offset = 0
                    while (offset < frames) {
                        val count = minOf(bucketEnd - cursor, (frames - offset).toLong()).toInt()
                        for (i in offset * 2 until (offset + count) * 2) peak = max(peak, abs(samples[i]))
                        cursor += count
                        offset += count
                        if (cursor == bucketEnd) {
                            peaks.put(peak.toDouble())
                            peak = 0f
                            bucketEnd = minOf(end, bucketEnd + bucket)
                        }
                    }
                }
                JSONObject().put("version", 1).put("sourceId", source)
                    .put("tileIndex", index).put("bucketFrames", bucket)
                    .put("startFrame", start).put("endFrame", end).put("peaks", peaks)
            }
        }
    }
}
