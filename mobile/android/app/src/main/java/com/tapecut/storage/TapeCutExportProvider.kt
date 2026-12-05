package com.tapecut.storage

import android.net.Uri
import androidx.core.content.FileProvider

/** Recognizes TapeCut’s archive extension when another app inspects a shared content URI. */
class TapeCutExportProvider : FileProvider() {
    override fun getType(uri: Uri): String? {
        val resolved = super.getType(uri)
        return when (uri.lastPathSegment?.substringAfterLast('.')?.lowercase()) {
            "tapecut" -> "application/x-tapecut"
            "wav" -> "audio/wav"
            "mp3" -> "audio/mpeg"
            else -> resolved
        }
    }
}
