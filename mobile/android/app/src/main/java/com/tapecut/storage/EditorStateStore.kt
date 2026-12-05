package com.tapecut.storage

import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import android.util.AtomicFile
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.UUID

/** A two-snapshot journal for the shared editor's serialized state. */
internal class EditorStateStore(private val context: Context) :
    SQLiteOpenHelper(context, "tapecut-editor.db", null, 3) {

    override fun onConfigure(db: SQLiteDatabase) {
        db.execSQL("PRAGMA synchronous = FULL")
    }

    override fun onCreate(db: SQLiteDatabase) {
        createSnapshotTables(db)
        createReclamationTable(db)
    }

    private fun createSnapshotTables(db: SQLiteDatabase) {
        db.execSQL(
            "CREATE TABLE snapshot_metadata (slot INTEGER PRIMARY KEY CHECK(slot IN (0, 1)), digest TEXT NOT NULL)",
        )
        db.execSQL(
            "CREATE TABLE snapshot_chunks (slot INTEGER NOT NULL CHECK(slot IN (0, 1)), " +
                "ordinal INTEGER NOT NULL, content BLOB NOT NULL, PRIMARY KEY(slot, ordinal))",
        )
    }

    private fun createReclamationTable(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE removed_sources (id TEXT PRIMARY KEY, process TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        require(oldVersion in 1..2 && newVersion == 3)
        if (oldVersion == 1) migrateLegacyRows(db)
        createReclamationTable(db)
    }

    private fun migrateLegacyRows(db: SQLiteDatabase) {
        createSnapshotTables(db)
        // The first prototype stored each snapshot in one row. Copy it in chunks to handle
        // libraries larger than the Android CursorWindow without reading an oversized row.
        for (slot in 0..1) {
            val length = db.rawQuery(
                "SELECT length(CAST(content AS BLOB)) FROM snapshots WHERE slot = ?", arrayOf(slot.toString()),
            ).use { if (it.moveToFirst()) it.getInt(0) else 0 }
            db.execSQL("INSERT INTO snapshot_metadata SELECT slot, digest FROM snapshots WHERE slot = ?", arrayOf(slot))
            for ((ordinal, offset) in (0 until length step CHUNK_BYTES).withIndex()) {
                db.execSQL(
                    "INSERT INTO snapshot_chunks SELECT slot, ?, substr(CAST(content AS BLOB), ?, ?) " +
                        "FROM snapshots WHERE slot = ?",
                    arrayOf(ordinal, offset + 1, CHUNK_BYTES, slot),
                )
            }
        }
        db.execSQL("DROP TABLE snapshots")
    }

    fun load(): JSONObject? {
        val db = writableDatabase
        db.beginTransactionNonExclusive()
        try {
            val verified = read(db, 0)?.let(::parse) ?: read(db, 1)?.let(::parse)?.put("recoveredSave", true)
            if (verified != null) {
                db.setTransactionSuccessful()
                return verified
            }
            db.rawQuery("SELECT EXISTS(SELECT 1 FROM snapshot_metadata)", null).use { rows ->
                check(!rows.moveToFirst() || rows.getInt(0) == 0) {
                    "TapeCut could not verify the saved library. Restore a project backup."
                }
            }
            val legacy = loadLegacy()
            db.setTransactionSuccessful()
            return legacy
        } finally {
            db.endTransaction()
        }
    }

    fun loadPrevious(): JSONObject? = readTransaction {
        read(it, 1)?.let(::parse)?.put("recoveredSave", true)
    }

    fun committedSources(ids: Set<String>): Map<String, JSONObject> = readTransaction { db ->
        val sources = mutableMapOf<String, JSONObject>()
        for (slot in 0..1) {
            if (sources.size == ids.size) break
            val projects = read(db, slot)?.let(::parse)?.optJSONArray("projects") ?: continue
            for (projectIndex in 0 until projects.length()) {
                val projectSources = projects.optJSONObject(projectIndex)?.optJSONArray("sources") ?: continue
                for (sourceIndex in 0 until projectSources.length()) {
                    val source = projectSources.optJSONObject(sourceIndex) ?: continue
                    val id = source.optString("id")
                    if (id in ids && source.has("sha256") && source.has("bytes")) sources.putIfAbsent(id, source)
                }
            }
        }
        sources
    }

    fun save(state: JSONObject) {
        require(validState(state)) { "This editor state uses an unsupported version." }
        val restored = state.optBoolean("recoveredSave")
        val copy = JSONObject(state.toString()).apply { remove("recoveredSave") }
        val body = copy.toString().toByteArray(Charsets.UTF_8)
        val db = writableDatabase
        db.beginTransaction()
        try {
            val current = read(db, 0)?.let(::parse)
            if (!restored && current != null) {
                recordRemovedSources(db, current, copy)
                copyCurrentToPrevious(db)
            }
            delete(db, 0)
            db.execSQL("INSERT INTO snapshot_metadata VALUES (0, ?)", arrayOf(sha256(body)))
            for ((ordinal, offset) in body.indices.step(CHUNK_BYTES).withIndex()) {
                val chunk = body.copyOfRange(offset, minOf(offset + CHUNK_BYTES, body.size))
                db.execSQL("INSERT INTO snapshot_chunks VALUES (0, ?, ?)", arrayOf(ordinal, chunk))
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun reclaimableSources(protectedIncoming: Set<String>): List<String> = readTransaction { db ->
        val protected = protectedIncoming.toMutableSet()
        for (slot in 0..1) {
            val verified = read(db, slot)?.let(::parse)?.let(SourceReclamation::references)
                ?: return@readTransaction emptyList()
            protected.addAll(verified.projects)
            protected.addAll(verified.pending)
        }
        db.rawQuery("SELECT id FROM removed_sources WHERE process <> ?", arrayOf(processToken)).use { rows ->
            buildList {
                while (rows.moveToNext()) {
                    val id = rows.getString(0)
                    if (id !in protected) add(id)
                }
            }
        }
    }

    fun forgetReclaimedSources(ids: List<String>) {
        if (ids.isEmpty()) return
        val db = writableDatabase
        db.beginTransaction()
        try {
            ids.forEach { db.execSQL("DELETE FROM removed_sources WHERE id = ?", arrayOf(it)) }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    private fun recordRemovedSources(db: SQLiteDatabase, current: JSONObject, next: JSONObject) {
        val before = SourceReclamation.references(current) ?: return
        val after = SourceReclamation.references(next) ?: return
        (before.projects - after.projects).forEach { id ->
            db.execSQL("INSERT OR REPLACE INTO removed_sources VALUES (?, ?)", arrayOf(id, processToken))
        }
    }

    private fun <T> readTransaction(action: (SQLiteDatabase) -> T): T {
        val db = writableDatabase
        db.beginTransactionNonExclusive()
        try {
            val result = action(db)
            db.setTransactionSuccessful()
            return result
        } finally {
            db.endTransaction()
        }
    }

    fun bytes(): Long {
        val db = context.getDatabasePath(databaseName)
        return listOf(db, File(db.path + "-wal"), File(db.path + "-journal")).sumOf { it.length() }
    }

    private fun copyCurrentToPrevious(db: SQLiteDatabase) {
        delete(db, 1)
        db.execSQL("INSERT INTO snapshot_metadata SELECT 1, digest FROM snapshot_metadata WHERE slot = 0")
        db.execSQL("INSERT INTO snapshot_chunks SELECT 1, ordinal, content FROM snapshot_chunks WHERE slot = 0")
    }

    private fun delete(db: SQLiteDatabase, slot: Int) {
        db.execSQL("DELETE FROM snapshot_metadata WHERE slot = ?", arrayOf(slot))
        db.execSQL("DELETE FROM snapshot_chunks WHERE slot = ?", arrayOf(slot))
    }

    private fun read(db: SQLiteDatabase, slot: Int): ByteArray? {
        val args = arrayOf(slot.toString())
        val digest = db.rawQuery("SELECT digest FROM snapshot_metadata WHERE slot = ?", args).use { cursor ->
            if (!cursor.moveToFirst()) return null
            cursor.getString(0)
        }
        val bytes = ByteArrayOutputStream()
        db.rawQuery("SELECT ordinal, content FROM snapshot_chunks WHERE slot = ? ORDER BY ordinal", args).use { cursor ->
            var ordinal = 0
            while (cursor.moveToNext()) {
                if (cursor.getInt(0) != ordinal++) return null
                bytes.write(cursor.getBlob(1))
            }
        }
        val contents = bytes.toByteArray()
        return contents.takeIf { sha256(it) == digest }
    }

    private fun loadLegacy(): JSONObject? {
        return listOf("editor-state.json", "editor-state-previous.json").firstNotNullOfOrNull { name ->
            val old = AtomicFile(File(context.filesDir, name))
            runCatching { parse(old.readFully()) }.getOrNull()
        }?.also(::save)
    }

    private fun parse(bytes: ByteArray): JSONObject? = runCatching {
        JSONObject(bytes.toString(Charsets.UTF_8)).takeIf(::validState)
    }.getOrNull()

    private fun validState(state: JSONObject): Boolean =
        state.optInt("version") == 1 && state.optJSONArray("projects") != null

    companion object {
        private const val CHUNK_BYTES = 96 * 1024
        private val processToken = UUID.randomUUID().toString()

        fun sha256(value: String): String = sha256(value.toByteArray(Charsets.UTF_8))

        private fun sha256(value: ByteArray): String = MessageDigest.getInstance("SHA-256")
            .digest(value).joinToString("") { "%02x".format(it) }
    }
}
