package com.tapecut.encoding

import android.os.ParcelFileDescriptor
import androidx.annotation.Keep
import java.io.File

@Keep
object Mp3Encoder {
    val available: Boolean by lazy {
        try {
            System.loadLibrary("tapecut_mp3")
            true
        } catch (_: UnsatisfiedLinkError) {
            false
        }
    }

    @Keep
    fun interface Listener {
        fun onProgress(value: Double)
    }

    private external fun encodeFile(input: Int, output: Int, kbps: Int, listener: Listener): Int

    fun encode(wav: File, dest: File, kbps: Int, progress: (Double) -> Unit) {
        check(available) { "The MP3 encoder is unavailable on this device." }
        val mode = ParcelFileDescriptor.MODE_CREATE or ParcelFileDescriptor.MODE_TRUNCATE or
            ParcelFileDescriptor.MODE_READ_WRITE
        ParcelFileDescriptor.open(wav, ParcelFileDescriptor.MODE_READ_ONLY).use { input ->
            ParcelFileDescriptor.open(dest, mode).use { output ->
                val result = encodeFile(input.fd, output.fd, kbps, Listener(progress))
                check(result == 1) { "TapeCut could not finish encoding the MP3." }
            }
        }
    }
}
