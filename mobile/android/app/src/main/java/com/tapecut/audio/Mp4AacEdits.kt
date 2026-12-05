package com.tapecut.audio

import java.io.File
import java.io.RandomAccessFile

/** Recognize a single contiguous, normal-speed presentation on a 48 kHz track. */
internal object Mp4AacEdits {
    private data class Atom(val name: Int, val start: Long, val end: Long)

    fun supported(file: File, trackId: Int, layout: AacPageReader.Layout): Boolean =
        RandomAccessFile(file, "r").use { input ->
            val roots = children(input, 0, input.length())
            if (roots.any { it.name == 0x6d6f6f66 }) return false // moof
            val movie = roots.singleOrNull { it.name == 0x6d6f6f76 } ?: return false // moov
            val parts = children(input, movie.start, movie.end)
            val header = parts.singleOrNull { it.name == 0x6d766864 } ?: return false // mvhd
            val movieScale = timedField(input, header)
            if (movieScale <= 0) return false
            for (track in parts.filter { it.name == 0x7472616b }) { // trak
                val sub = children(input, track.start, track.end)
                val trackHeader = sub.singleOrNull { it.name == 0x746b6864 } ?: continue // tkhd
                if (timedField(input, trackHeader).toInt() != trackId) continue
                val media = sub.singleOrNull { it.name == 0x6d646961 } ?: return false // mdia
                val mediaHeader = children(input, media.start, media.end)
                    .singleOrNull { it.name == 0x6d646864 } ?: return false // mdhd
                if (timedField(input, mediaHeader) != projectRate.toLong()) return false
                val lists = sub.filter { it.name == 0x65647473 } // edts
                if (lists.isEmpty()) return layout.firstTimestampUs == 0L && layout.delayFrames == 0
                val list = lists.singleOrNull() ?: return false
                val edit = children(input, list.start, list.end).singleOrNull { it.name == 0x656c7374 }
                    ?: return false // elst
                return contiguous(input, edit, movieScale, layout)
            }
            false
        }

    private fun contiguous(input: RandomAccessFile, atom: Atom, movieScale: Long,
        layout: AacPageReader.Layout): Boolean {
        if (atom.end - atom.start < 20) return false
        input.seek(atom.start)
        val version = (input.readInt() ushr 24)
        if (input.readInt() != 1) return false
        val (length, mediaStart) = when {
            version == 0 -> input.readInt().toLong().and(0xffffffffL) to input.readInt().toLong()
            version == 1 && atom.end - atom.start >= 28 -> input.readLong() to input.readLong()
            else -> return false
        }
        if (input.readInt() != 0x00010000 || length !in 1..(movieScale * 7_200L)) return false
        val duration = (length * projectRate + movieScale / 2) / movieScale
        val priming = Math.floorDiv(layout.firstTimestampUs * projectRate + 500_000, 1_000_000)
        return duration == layout.frames && mediaStart == layout.delayFrames.toLong() && priming == -mediaStart
    }

    private fun timedField(input: RandomAccessFile, atom: Atom): Long {
        if (atom.end - atom.start < 16) return -1
        input.seek(atom.start)
        val offset = when (input.readUnsignedByte()) {
            0 -> 12L
            1 -> 20L
            else -> return -1
        }
        if (atom.end - atom.start < offset + 4) return -1
        input.seek(atom.start + offset)
        return input.readInt().toLong() and 0xffffffffL
    }

    private fun children(input: RandomAccessFile, start: Long, end: Long): List<Atom> {
        val atoms = mutableListOf<Atom>()
        var cursor = start
        while (cursor < end) {
            require(atoms.size < 4096 && end - cursor >= 8) { "Invalid MP4 atom directory." }
            input.seek(cursor)
            val size = input.readInt().toLong() and 0xffffffffL
            val name = input.readInt()
            val headerSize = if (size == 1L) 16L else 8L
            val length = when (size) {
                0L -> end - cursor
                1L -> {
                    require(end - cursor >= 16) { "Invalid extended MP4 atom." }
                    input.readLong()
                }
                else -> size
            }
            require(length in headerSize..(end - cursor)) { "Invalid MP4 atom extent." }
            atoms.add(Atom(name, cursor + headerSize, cursor + length))
            cursor += length
        }
        return atoms
    }
}
