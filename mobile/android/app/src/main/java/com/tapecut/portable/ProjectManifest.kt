package com.tapecut.portable

import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

internal fun JSONObject.rows(key: String): List<JSONObject> {
    val array = getJSONArray(key)
    return List(array.length()) { array.getJSONObject(it) }
}

private fun JSONObject.selected(vararg keys: String): JSONObject =
    JSONObject().also { obj -> keys.forEach { obj.put(it, get(it)) } }

private fun JSONObject.index(key: String, maxCount: Int): Map<String, JSONObject> {
    val values = rows(key)
    require(values.size <= maxCount) { "Too many entries in $key." }
    val map = values.associateBy { it.text("id") }
    require(values.size == map.size) { "Duplicate identifier in $key." }
    return map
}

private fun JSONObject.text(key: String): String {
    val value = get(key)
    require(value is String && value.isNotBlank() && value.length <= 512 && value.none { it.isISOControl() }) {
        "Invalid $key in project."
    }
    return value
}

private fun JSONObject.whole(key: String, max: Long, min: Long = 0): Long {
    val value = get(key)
    require(value is Number) { "Invalid number in $key." }
    val integer = value.toLong()
    require(value.toDouble() == integer.toDouble() && integer in min..max) { "Out-of-range $key." }
    return integer
}

private fun JSONObject.gain(key: String, max: Double) {
    val value = get(key)
    require(value is Number && value.toDouble() in 0.0..max) { "Invalid $key." }
}

internal object ProjectManifest {
    const val maxBytes = 4L * 1024 * 1024 * 1024
    private const val maxFrames = 2L * 60 * 60 * 48_000
    private val digest = Regex("[a-fA-F0-9]{64}")
    val mediaPath = Regex("media/[A-Za-z0-9_-][A-Za-z0-9._-]{0,190}")

    private val colors = mapOf("violet" to "#9775FF", "teal" to "#22D4BD", "pink" to "#F78CB4",
        "blue" to "#54ADFF", "green" to "#78D66C", "coral" to "#FC8778")

    private fun displayColor(value: String): String = colors[value.lowercase()] ?: value.also {
        require(Regex("#[a-fA-F0-9]{6}").matches(it)) { "Unsupported track color." }
    }

    fun encode(local: JSONObject, metadata: (String) -> JSONObject): JSONObject {
        val project = local.selected("id", "name", "revision", "masterGain").put("sampleRate", 48000)
        val assets = JSONArray()
        val sources = local.rows("sources").map { source ->
            val id = source.getString("id")
            val info = metadata(id)
            val ext = source.getString("name").substringAfterLast('.', "").lowercase()
                .takeIf { it.matches(Regex("[a-z0-9]{1,8}")) } ?: "bin"
            assets.put(info.selected("id", "sha256", "bytes", "mimeType").put("path", "media/$id.$ext"))
            source.selected("id", "name").put("channels", info.getInt("channels")).put("assetId", id)
                .put("durationFrames", source.getLong("frames")).put("streamIndex", info.getInt("streamIndex"))
                .also { target ->
                    for (key in listOf("originalSampleRate", "codec")) {
                        if (info.has(key)) target.put(key, info.get(key))
                    }
                }
        }
        project.put("sources", JSONArray(sources))
        project.put("tracks", JSONArray(local.rows("tracks").map { track ->
            track.selected("id", "name", "color", "gain", "solo").put("muted", track.getBoolean("mute"))
        }))
        project.put("clips", JSONArray(local.rows("clips").map { clip ->
            clip.selected("id", "name", "trackId", "sourceId", "gain")
                .put("startFrames", clip.getLong("start")).put("offsetFrames", clip.getLong("inFrame"))
                .put("durationFrames", clip.getLong("outFrame") - clip.getLong("inFrame"))
                .put("fadeInFrames", clip.getLong("fadeIn")).put("fadeOutFrames", clip.getLong("fadeOut"))
        }))
        val loop = local.optJSONObject("loop")
        project.put("loop", loop?.let { JSONObject().put("startFrames", it.getLong("start"))
            .put("endFrames", it.getLong("end")) } ?: JSONObject.NULL)
        return JSONObject().put("format", "tapecut-project").put("formatVersion", 1)
            .put("rendererVersion", 1).put("project", project).put("assets", assets).also(::validate)
    }

    fun validate(manifest: JSONObject) {
        require(manifest.text("format") == "tapecut-project") { "Choose a TapeCut project." }
        manifest.whole("formatVersion", 1, 1)
        manifest.whole("rendererVersion", 1, 1)
        val assets = manifest.index("assets", 252)
        val paths = mutableSetOf<String>()
        var total = 0L
        for (asset in assets.values) {
            val path = asset.text("path")
            require(mediaPath.matches(path) && paths.add(path)) { "Invalid media path in project." }
            require(digest.matches(asset.text("sha256"))) { "Invalid media checksum." }
            asset.text("mimeType")
            total += asset.whole("bytes", maxBytes, 1)
            require(total <= maxBytes) { "Project exceeds the transfer size limit." }
        }

        val project = manifest.getJSONObject("project")
        project.text("id")
        project.text("name")
        project.whole("revision", 9_007_199_254_740_991)
        project.whole("sampleRate", 48000, 48000)
        project.gain("masterGain", 1.5)
        val tracks = project.index("tracks", 128)
        for (track in tracks.values) {
            track.text("name")
            displayColor(track.text("color"))
            track.gain("gain", 1.5)
            require(track.get("muted") is Boolean && track.get("solo") is Boolean) { "Invalid track audibility." }
        }
        val sources = project.index("sources", 252)
        val referenced = mutableSetOf<String>()
        for (source in sources.values) {
            source.text("name")
            val assetId = source.text("assetId")
            require(assetId in assets) { "A source has no original media." }
            referenced.add(assetId)
            source.whole("durationFrames", maxFrames, 1)
            source.whole("channels", 2, 1)
            source.whole("streamIndex", 255)
        }
        require(referenced == assets.keys) { "Project contains unreferenced originals." }
        for (clip in project.index("clips", 4096).values) {
            clip.text("name")
            require(clip.text("trackId") in tracks) { "A clip has no destination track." }
            val source = requireNotNull(sources[clip.text("sourceId")]) { "A clip has no source." }
            clip.gain("gain", 2.0)
            val offset = clip.whole("offsetFrames", maxFrames)
            val duration = clip.whole("durationFrames", maxFrames, 960)
            val start = clip.whole("startFrames", maxFrames)
            require(offset + duration <= source.getLong("durationFrames") && start + duration <= maxFrames) {
                "A clip extends beyond its supported range."
            }
            require(clip.whole("fadeInFrames", duration) + clip.whole("fadeOutFrames", duration) <= duration) {
                "A clip's fades exceed its duration."
            }
        }
        if (!project.isNull("loop")) {
            val loop = project.getJSONObject("loop")
            require(loop.whole("endFrames", maxFrames) > loop.whole("startFrames", maxFrames)) { "Invalid loop range." }
        }
    }

    /** Build fresh local entities only after every original is checked and prepared. */
    fun decode(project: JSONObject, restored: Map<String, JSONObject>): JSONObject {
        val local = project.selected("name", "revision", "masterGain").put("id", UUID.randomUUID().toString())
            .put("updatedAt", System.currentTimeMillis())
        val trackIds = mutableMapOf<String, String>()
        local.put("tracks", JSONArray(project.rows("tracks").map { track ->
            val id = UUID.randomUUID().toString()
            trackIds[track.getString("id")] = id
            track.selected("name", "gain", "solo").put("color", displayColor(track.getString("color"))).put("id", id).put("mute", track.getBoolean("muted"))
        }))
        local.put("sources", JSONArray(project.rows("sources").map { restored.getValue(it.getString("id")) }))
        local.put("clips", JSONArray(project.rows("clips").map { clip ->
            val offset = clip.getLong("offsetFrames")
            clip.selected("name", "gain").put("id", UUID.randomUUID().toString())
                .put("trackId", trackIds.getValue(clip.getString("trackId")))
                .put("sourceId", restored.getValue(clip.getString("sourceId")).getString("id"))
                .put("start", clip.getLong("startFrames")).put("inFrame", offset)
                .put("outFrame", offset + clip.getLong("durationFrames"))
                .put("fadeIn", clip.getLong("fadeInFrames")).put("fadeOut", clip.getLong("fadeOutFrames"))
        }))
        val loop = project.optJSONObject("loop")
        return local.put("loop", loop?.let { JSONObject().put("start", it.getLong("startFrames"))
            .put("end", it.getLong("endFrames")) } ?: JSONObject.NULL)
    }
}
