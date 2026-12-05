package com.tapecut.storage

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap

/** Cold-start cleanup for source handles removed by a verified library commit. */
internal class SourceReclamation(private val storage: TapeCutStorage) {
    fun onLoad(state: JSONObject?) {
        if (!opened.add(storage.inbox.absolutePath) || state == null || state.optBoolean("recoveredSave")) return
        runCatching {
            val protectedIncoming = incomingSources() ?: return
            val reclaimed = storage.editorState.reclaimableSources(protectedIncoming)
                .filter(storage::reclaimRemovedSource)
            storage.editorState.forgetReclaimedSources(reclaimed)
        }
    }

    private fun incomingSources(): Set<String>? = runCatching {
        val protected = mutableSetOf<String>()
        for (folder in checkNotNull(storage.inbox.listFiles())) {
            val base = File(folder, "prepared.json")
            val backup = File(folder, "prepared.json.bak")
            val pending = File(folder, "prepared.json.new")
            val receipt = when {
                backup.isFile -> backup
                base.isFile -> base
                pending.exists() -> return null
                else -> continue
            }
            val result = JSONObject(receipt.readText()).get("result")
            when (result) {
                is JSONObject -> protected.addAll(projectSources(result))
                is JSONArray -> protected.addAll(arrayById(result).keys.map(TapeCutStorage::checkedId))
                else -> error("Invalid prepared import receipt.")
            }
        }
        protected
    }.getOrNull()

    companion object {
        private val opened = ConcurrentHashMap.newKeySet<String>()

        internal data class References(val projects: Set<String>, val pending: Set<String>)

        internal fun references(state: JSONObject): References? = runCatching {
            val projects = arrayById(state.getJSONArray("projects")).values.flatMap(::projectSources).toSet()
            val pending = when (val export = state.opt("pendingExport")) {
                null, JSONObject.NULL -> emptySet()
                is JSONObject -> projectSources(export.getJSONObject("project")).toMutableSet().apply {
                    val scope = export.requiredString("scope")
                    require(scope in setOf("project", "loop", "selection"))
                    require(export.frame("start") < export.frame("end"))
                    if (scope == "selection") {
                        require(TapeCutStorage.checkedId(export.requiredString("sourceId")) in this)
                    }
                }
                else -> error("Invalid pending export.")
            }
            References(projects, pending)
        }.getOrNull()

        private fun projectSources(project: JSONObject): Set<String> {
            project.requiredString("id")
            require(project.requiredString("name").isNotBlank())
            project.frame("revision")
            project.gain("masterGain", 1.5)
            val sources = arrayById(project.getJSONArray("sources"))
            val framesBySource = sources.mapValues { (id, source) ->
                TapeCutStorage.checkedId(id)
                require(source.opt("name") is String && source.optJSONArray("peaks") != null)
                source.frame("frames").also { require(it > 0) }
            }
            val tracks = arrayById(project.getJSONArray("tracks"))
            tracks.values.forEach {
                require(it.opt("name") is String && it.opt("mute") is Boolean && it.opt("solo") is Boolean)
                it.gain("gain", 1.5)
            }
            arrayById(project.getJSONArray("clips")).values.forEach { clip ->
                require(clip.requiredString("trackId") in tracks)
                val available = checkNotNull(framesBySource[clip.requiredString("sourceId")])
                val start = clip.frame("start")
                val offset = clip.frame("inFrame")
                val end = clip.frame("outFrame")
                require(end > offset && end <= available && start <= MAX_SAFE_INTEGER - (end - offset))
                require(clip.frame("fadeIn") <= end - offset && clip.frame("fadeOut") <= end - offset)
                clip.gain("gain", 2.0)
            }
            when (val loop = project.opt("loop")) {
                null, JSONObject.NULL -> Unit
                is JSONObject -> require(loop.frame("start") < loop.frame("end"))
                else -> error("Invalid loop.")
            }
            return sources.keys
        }

        private fun arrayById(entries: JSONArray): Map<String, JSONObject> = buildMap {
            repeat(entries.length()) { index ->
                val entry = entries.getJSONObject(index)
                val id = entry.requiredString("id")
                require(id !in this)
                put(id, entry)
            }
        }

        private fun JSONObject.requiredString(key: String): String {
            val value = get(key)
            require(value is String && value.isNotEmpty())
            return value
        }

        private fun JSONObject.frame(key: String): Long {
            val number = (get(key) as? Number)?.toDouble() ?: error("Invalid frame position.")
            require(number in 0.0..MAX_SAFE_INTEGER.toDouble() && number == number.toLong().toDouble())
            return number.toLong()
        }

        private fun JSONObject.gain(key: String, max: Double) {
            val number = (get(key) as? Number)?.toDouble() ?: error("Invalid gain.")
            require(number in 0.0..max)
        }

        private const val MAX_SAFE_INTEGER = 9_007_199_254_740_991L
    }
}
