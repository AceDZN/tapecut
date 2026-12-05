package com.tapecut.storage

import java.io.ByteArrayInputStream
import java.io.InputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.Random
import kotlin.math.PI
import kotlin.math.exp
import kotlin.math.sin

/** Original synthesized stems that require no external media. */
internal enum class DemoAudio(val filename: String, val seconds: Int) {
    STATION("Station.wav", 12),
    UNDERPASS("Underpass.wav", 12),
    DOOR("Door.wav", 3);

    fun open(): InputStream {
        val frames = seconds * RATE
        val dataSize = frames * 2
        val wav = ByteBuffer.allocate(44 + dataSize).order(ByteOrder.LITTLE_ENDIAN)
        wav.put("RIFF".toByteArray(Charsets.US_ASCII))
        wav.putInt(36 + dataSize)
        wav.put("WAVEfmt ".toByteArray(Charsets.US_ASCII))
        wav.putInt(16).putShort(1).putShort(1).putInt(RATE).putInt(RATE * 2).putShort(2).putShort(16)
        wav.put("data".toByteArray(Charsets.US_ASCII))
        wav.putInt(dataSize)

        val random = Random(33)
        var filteredNoise = 0.0
        repeat(frames) { frame ->
            val time = frame.toDouble() / RATE
            filteredNoise += (random.nextDouble() * 2 - 1 - filteredNoise) * 0.09
            val sample = when (this) {
                STATION -> {
                    val local = time % 3.2
                    val age = local % 0.48
                    val pitch = STATION_PITCHES[(local / 0.48).toInt().coerceAtMost(STATION_PITCHES.lastIndex)]
                    val phase = 2 * PI * pitch * age
                    val tone = (sin(phase) + sin(phase * 2.003) * 0.27 + sin(phase * 3.01) * 0.13)
                    val envelope = minOf(1.0, age * 450) * exp(-age * 10) * if (local < 1.44) 0.34 else 0.0
                    tone * envelope + filteredNoise * 0.035
                }
                UNDERPASS -> {
                    val age = time % 0.5
                    val pitch = BASS_PITCHES[(time / 2).toInt() % BASS_PITCHES.size]
                    val phase = 2 * PI * pitch * time
                    val bass = (sin(phase) + sin(phase * 2) * 0.18) * 0.48 + filteredNoise * 0.10
                    bass * minOf(1.0, age * 150) * exp(-age * 6)
                }
                DOOR -> {
                    val age = (time - 0.13).coerceAtLeast(0.0)
                    val slide = filteredNoise * 0.7 * minOf(1.0, age * 12) * exp(-age * 4)
                    val impactAge = (time - 0.64).coerceAtLeast(0.0)
                    val phase = 2 * PI * (48 * impactAge + 6 * (1 - exp(-impactAge * 18)))
                    val impact = (sin(phase) * 0.52 + filteredNoise * 0.7) *
                        minOf(1.0, impactAge * 400) * exp(-impactAge * 19)
                    slide + impact
                }
            }
            val edge = minOf(1.0, frame / 240.0, (frames - frame) / 240.0)
            wav.putShort(((sample * edge).coerceIn(-1.0, 1.0) * Short.MAX_VALUE).toInt().toShort())
        }
        return ByteArrayInputStream(wav.array())
    }

    companion object {
        private const val RATE = 48_000
        private val STATION_PITCHES = doubleArrayOf(659.255, 523.251, 392.0)
        private val BASS_PITCHES = doubleArrayOf(65.406, 77.782, 87.307, 58.270)
    }
}
