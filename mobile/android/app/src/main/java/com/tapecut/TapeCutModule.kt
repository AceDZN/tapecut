package com.tapecut

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.LifecycleEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.tapecut.audio.PlaybackFocusUnavailable
import com.tapecut.audio.TapeCutAudio
import com.tapecut.encoding.Mp3Encoder
import com.tapecut.portable.PortableProjects
import com.tapecut.storage.DemoAudio
import com.tapecut.storage.TapeCutExportService
import com.tapecut.storage.ExportRecovery
import com.tapecut.storage.SourceRecovery
import com.tapecut.storage.SourceReclamation
import com.tapecut.storage.ImportJobs
import com.tapecut.storage.TapeCutStorage
import com.tapecut.storage.TapeCutPlaybackService
import org.json.JSONArray
import org.json.JSONObject
import java.io.Closeable
import java.io.File
import java.io.FileOutputStream
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicLong

class TapeCutModule(private val context: ReactApplicationContext) : NativeTapeCutSpec(context),
    LifecycleEventListener {
    private val audio by lazy { TapeCutAudio(context) }
    private val storage by lazy { TapeCutStorage(context, audio) }
    private val portable by lazy { PortableProjects(storage, context.cacheDir) }
    private val exportRecovery by lazy { ExportRecovery(context, storage) }
    private val sourceRecovery by lazy { SourceRecovery(context, storage) }
    private val reclaimSources by lazy { SourceReclamation(storage) }
    private val windowPosture = WindowPosture(context)
    private val waveformTiles = com.tapecut.audio.WaveformTiles { storage }
    private val importJobs = ImportJobs()
    private val io = Executors.newSingleThreadExecutor()
    private val playbackIo = Executors.newSingleThreadExecutor { Thread(it, "TapeCut transport preparation") }
    private val stateIo = Executors.newSingleThreadExecutor()
    private val exportIo = Executors.newSingleThreadExecutor { task ->
        Thread({
            Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
            task.run()
        }, "TapeCut export")
    }
    private val main = Handler(Looper.getMainLooper())
    private val exportLock = Any()
    private var runningExport: RenderJob? = null
    private var exportClosed = false
    private val playbackGeneration = AtomicLong()
    private val playbackLock = Any()
    @Volatile private var hostResumed = false
    @Volatile private var background = false
    @Volatile private var foregroundServiceRequested = false
    private var arrangement: Arrangement? = null
    private var auditionSourceId: String? = null

    private class Arrangement(var project: JSONObject, val loopRequested: Boolean) {
        val id: String = project.getString("id")
        var pausedFrame: Long? = null
        fun loop(): JSONObject? = project.optJSONObject("loop").takeIf { loopRequested }
    }
    private var picker: Picker? = null
    private var share: Share? = null

    private data class Picker(
        val request: Int,
        val promise: Promise,
        val artifact: File? = null,
        val sourceId: String? = null,
        val importRun: ImportJobs.Run? = null,
        val maxItems: Int = MAX_INCOMING_ITEMS,
    )
    private data class Share(val promise: Promise, val callback: PendingIntent, val receiver: BroadcastReceiver)
    private class RenderJob(val requestKey: String, firstId: String, firstPromise: Promise) {
        val aliases = linkedSetOf(firstId)
        val receipts = mutableListOf(firstPromise)
        var workspace: ExportRecovery.Workspace? = null
        var finalizing = false
        var worker: Thread? = null
        @Volatile var stage = "queued"
        @Volatile var progress = 0.0
        var service: TapeCutExportService.Ticket? = null
        @Volatile var interrupted = false
        @Volatile var cancelled = false

        fun cancel() {
            if (finalizing) return
            cancelled = true
            if (stage == "preparing") worker?.interrupt()
        }

        fun checkCancellation() {
            if (interrupted) throw IllegalStateException("Android paused this export. Resume it in TapeCut.")
            if (cancelled) throw CancellationException("Export cancelled.")
        }
    }

    private val activityEvents = object : BaseActivityEventListener() {
        override fun onActivityResult(activity: Activity, request: Int, result: Int, data: Intent?) {
            if (request == SHARE_REQUEST) {
                val active = share ?: return
                // The chooser selection broadcast and activity result may arrive in either order.
                main.postDelayed({ if (share === active) finishShare(false) }, 400)
                return
            }
            val pending = picker?.takeIf { it.request == request } ?: return
            picker = null
            if (result != Activity.RESULT_OK || data == null) {
                pending.importRun?.finish()
                resolve(pending.promise, if (request == SAVE_REQUEST || request == RELINK_REQUEST) false else JSONObject.NULL)
                return
            }
            submit(pending.promise) {
                when (request) {
                    MEDIA_REQUEST -> importUris(selectedUris(data), checkNotNull(pending.importRun), pending.maxItems)
                    BUNDLE_REQUEST -> portable.importBundle(open(checkNotNull(data.data)))
                    SAVE_REQUEST -> saveToProvider(checkNotNull(data.data), checkNotNull(pending.artifact))
                    RELINK_REQUEST -> open(checkNotNull(data.data)).use {
                        sourceRecovery.relink(checkNotNull(pending.sourceId), it)
                    }
                    else -> error("Unexpected file picker result.")
                }
            }
        }

        override fun onNewIntent(intent: Intent) {
            acceptIncoming(intent)
        }
    }

    override fun getName() = NAME

    override fun initialize() {
        super.initialize()
        context.addActivityEventListener(activityEvents)
        context.addLifecycleEventListener(this)
        main.post { context.currentActivity?.intent?.let(::acceptIncoming) }
    }

    override fun invalidate() {
        context.removeActivityEventListener(activityEvents)
        context.removeLifecycleEventListener(this)
        main.post { windowPosture.pause() }
        waveformTiles.close()
        importJobs.cancelActive()
        main.post {
            picker?.let {
                it.importRun?.finish()
                fail(it.promise, IllegalStateException("TapeCut closed before the file picker finished."))
            }
            picker = null
            finishShare(false)
        }
        stopPlayback()
        synchronized(exportLock) {
            exportClosed = true
            runningExport?.cancel()
        }
        io.execute {
            storage.closePeakWorker()
            playbackIo.execute {
                exportIo.execute { audio.close() }
                exportIo.shutdown()
            }
            playbackIo.shutdown()
        }
        io.shutdown()
        stateIo.execute { storage.editorState.close() }
        stateIo.shutdown()
        super.invalidate()
    }

    override fun onHostResume() {
        hostResumed = true
        windowPosture.resume(context.currentActivity)
        context.currentActivity?.intent?.let(::acceptIncoming)
    }

    override fun onHostPause() {
        hostResumed = false
        windowPosture.pause()
        synchronized(playbackLock) { if (arrangement == null || !background || !foregroundServiceRequested) stopPlayback() }
    }

    override fun onHostDestroy() {
        synchronized(playbackLock) { if (arrangement == null || !background || !foregroundServiceRequested) stopPlayback() }
    }

    override fun execute(action: String, payloadJSON: String, promise: Promise) {
        val payload = try {
            JSONObject(payloadJSON)
        } catch (failure: Exception) {
            fail(promise, failure)
            return
        }
        when (action) {
            "importMedia" -> main.post {
                handle(promise) {
                    val keyPayload = if (payload.has("jobId")) payload
                        else JSONObject().put("jobId", UUID.randomUUID().toString())
                    val run = importJobs.begin(ExportRecovery.key(keyPayload))
                    try {
                        val video = payload.optString("kind") == "videos"
                        val maxItems = payload.optInt("maxSources", MAX_INCOMING_ITEMS).coerceIn(0, MAX_INCOMING_ITEMS)
                        require(maxItems > 0) { "This project has reached its source limit. Remove a source or create a new project." }
                        val photoPicker = Intent(MediaStore.ACTION_PICK_IMAGES).setType("video/*")
                        val pickerIntent = if (video && Build.VERSION.SDK_INT >= 33 &&
                            photoPicker.resolveActivity(context.packageManager) != null
                        ) photoPicker.apply {
                            if (maxItems > 1) putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX,
                                minOf(maxItems, MediaStore.getPickImagesMaxLimit()))
                        } else openMediaIntent(video, maxItems > 1)
                        launchPicker(MEDIA_REQUEST, pickerIntent, promise, importRun = run, maxItems = maxItems)
                    } catch (failure: Exception) {
                        run.finish()
                        throw failure
                    }
                }
            }
            "relink" -> main.post {
                handle(promise) {
                    val id = TapeCutStorage.checkedId(payload.getString("sourceId"))
                    val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("audio/*", "video/*", "application/octet-stream"))
                    launchPicker(RELINK_REQUEST, intent, promise, sourceId = id)
                }
            }
            "importBundle" -> main.post {
                handle(promise) {
                    launchPicker(
                        BUNDLE_REQUEST,
                        Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                            .setType("*/*"),
                        promise,
                    )
                }
            }
            "share", "saveFile" -> {
                io.execute {
                    handle(promise) {
                        val file = storage.artifact(payload.getString("path"))
                        main.post {
                            handle(promise) {
                                if (action == "share") shareArtifact(file, promise)
                                else launchPicker(
                                    SAVE_REQUEST,
                                    Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                                        .setType(mimeFor(file)).putExtra(Intent.EXTRA_TITLE, file.name),
                                    promise,
                                    file,
                                )
                            }
                        }
                    }
                }
            }
            "load", "loadPrevious", "save" -> stateIo.execute {
                handle(promise) {
                    val result = when (action) {
                        "load" -> storage.editorState.load().also(reclaimSources::onLoad) ?: JSONObject.NULL
                        "loadPrevious" -> storage.editorState.loadPrevious() ?: JSONObject.NULL
                        else -> {
                            storage.editorState.save(payload.getJSONObject("state"))
                            JSONObject.NULL
                        }
                    }
                    resolve(promise, result)
                }
            }
            "windowLayout" -> handle(promise) { resolve(promise, windowPosture.read()) }
            "waveformTiles" -> handle(promise) {
                waveformTiles.submit(payload, { resolve(promise, it) }, { fail(promise, it) })
            }
            "cancelWaveformTiles" -> handle(promise) {
                waveformTiles.cancel(payload.getString("requestId"))
                resolve(promise, JSONObject.NULL)
            }
            "outputHealth" -> handle(promise) {
                val health = audio.outputHealth
                resolve(promise, health?.let {
                    JSONObject().put("backend", it.backend).putOpt("underruns", it.underruns).put("framesWritten", it.framesWritten)
                } ?: JSONObject.NULL)
            }
            "transport" -> handle(promise) { resolve(promise, transport()) }
            "stop" -> handle(promise) {
                val receipt = synchronized(playbackLock) {
                    val owner = arrangement
                    val sourceId = auditionSourceId
                    val frame = owner?.pausedFrame ?: audio.pause()
                    stopPlayback()
                    when {
                        owner != null -> JSONObject().put("projectId", owner.id).put("frame", frame)
                        sourceId != null -> JSONObject().put("sourceId", sourceId).put("frame", frame)
                        else -> null
                    }
                }
                resolve(promise, receipt ?: JSONObject.NULL)
            }
            "background" -> handle(promise) {
                synchronized(playbackLock) {
                    background = payload.optBoolean("enabled")
                    if (background && audio.state().playing) arrangement?.let(::startPlaybackService)
                    else if (!background) {
                        if (arrangement?.pausedFrame != null || !hostResumed) stopPlayback()
                        else stopPlaybackService()
                    }
                }
                resolve(promise, JSONObject.NULL)
            }
            "play", "audition" -> {
                val generation = synchronized(playbackLock) {
                    stopPlayback()
                    playbackGeneration.get()
                }
                submitPlayback(promise) { startPlayback(action, payload, generation) }
            }
            "updatePlan" -> submitPlayback(promise) {
                updatePlan(payload.getJSONObject("project"), payload.optBoolean("provisional"))
            }
            "job" -> handle(promise) {
                val id = ExportRecovery.key(payload)
                val importing = importJobs.find(id)
                if (importing != null) {
                    resolve(promise, importing.snapshot())
                    return@handle
                }
                val live = synchronized(exportLock) { runningExport?.takeIf { id in it.aliases } }
                if (live != null) resolve(promise, describe(live))
                else submit(promise) { exportRecovery.inspect(id, audio::checkpointFrames) }
            }
            "cancel" -> handle(promise) {
                val id = ExportRecovery.key(payload)
                val importing = importJobs.find(id)
                if (importing != null) {
                    importing.cancel(payload.optString("token").takeIf { it.isNotBlank() })
                    resolve(promise, JSONObject.NULL)
                    return@handle
                }
                val live = synchronized(exportLock) {
                    runningExport?.takeIf { id in it.aliases }?.also(RenderJob::cancel)
                }
                if (live != null) resolve(promise, JSONObject.NULL)
                else exportIo.execute {
                    handle(promise) {
                        exportRecovery.discard(id)
                        resolve(promise, JSONObject.NULL)
                    }
                }
            }
            "render" -> handle(promise) { enqueueRender(payload, promise) }
            else -> submit(promise) { run(action, payload) }
        }
    }

    private fun run(action: String, payload: JSONObject): Any = when (action) {
        "demo" -> createDemo()
        "incoming" -> nextIncoming()
        "importIncoming" -> importIncoming(payload.getString("token"))
        "dismissIncoming" -> {
            File(storage.inbox, TapeCutStorage.checkedId(payload.getString("token"))).deleteRecursively()
            JSONObject.NULL
        }
        "exportBundle" -> portable.exportBundle(payload.getJSONObject("project"))
        "storage" -> storage.usage()
        "sourceStatus" -> sourceRecovery.status(payload.getJSONArray("sourceIds"))
        "sourceMetadata" -> storage.sourceMetadata(payload.getJSONArray("sourceIds"))
        "clearCache" -> {
            stopPlayback()
            storage.clearCache()
            JSONObject.NULL
        }
        "capabilities" -> JSONObject().put("mp3", Mp3Encoder.available).put("wav", true)
            .put("sourceMetadata", true)
            .put("windowLayout", true).put("waveformTiles", true).put("projectBundle", true).put("background", true).put("remoteProjectTransport", true).put("transportStopReceipt", true).put("relink", true).put("importJobs", true)
        else -> error("Unsupported TapeCut action: $action")
    }

    private fun startPlayback(action: String, payload: JSONObject, generation: Long): Any {
        val checkCurrent = {
            if (generation != playbackGeneration.get() || !hostResumed) throw CancellationException()
        }
        checkCurrent()
        val selection = action == "audition"
        val requestedStart = payload.getLong(if (selection) "start" else "fromFrame")
        val loopRequested = payload.optBoolean("loop")
        val project = if (selection) {
            selectionPlan(payload.getString("sourceId"), requestedStart, payload.getLong("end"), boundaryRamp = false)
        } else payload.getJSONObject("project")
        val owner = if (selection) null else Arrangement(project, loopRequested)
        val loop = owner?.loop()
        val loopStart = loop?.getLong("start")
        val end = loop?.getLong("end") ?: arrangementEnd(project)
        val start = when {
            selection -> (payload.optLong("position", requestedStart).takeIf {
                it >= requestedStart && it - requestedStart < end
            } ?: requestedStart) - requestedStart
            loopStart != null && requestedStart !in loopStart until end -> loopStart
            else -> requestedStart
        }
        if (end <= start) return JSONObject.NULL
        withPcm(project, checkCurrent) { plan, retainSources ->
            synchronized(playbackLock) {
                checkCurrent()
                audio.play(
                    plan, start, end, if (selection) loopRequested else loop != null,
                    positionOffset = if (selection) requestedStart else 0,
                    loopStartFrame = if (selection) 0L else loopStart ?: start,
                    retainSources = retainSources,
                )
                arrangement = owner
                auditionSourceId = if (selection) payload.getString("sourceId") else null
                if (background && owner != null) startPlaybackService(owner)
            }
        }
        return JSONObject.NULL
    }

    private fun updatePlan(project: JSONObject, provisional: Boolean): Any {
        val id = project.getString("id")
        val owner = synchronized(playbackLock) {
            val active = arrangement?.takeIf { it.id == id } ?: return JSONObject.NULL
            if (!audio.state().playing) {
                if (!provisional && active.pausedFrame != null) active.project = project
                return JSONObject.NULL
            }
            active
        }
        val generation = playbackGeneration.get()
        val checkCurrent = {
            synchronized(playbackLock) {
                if (generation != playbackGeneration.get() || arrangement !== owner || owner.pausedFrame != null) {
                    throw CancellationException()
                }
            }
        }
        val loop = project.optJSONObject("loop").takeIf { owner.loopRequested }
        try {
            withPcm(project, checkCurrent) { plan, retainSources ->
                synchronized(playbackLock) {
                    checkCurrent()
                    if (arrangement !== owner) return@synchronized
                    val queued = audio.updatePlan(
                        plan, loop?.getLong("end") ?: arrangementEnd(project), loop?.getLong("start"),
                        retainSources, looping = loop != null,
                    )
                    if (!provisional && (queued || owner.pausedFrame != null)) owner.project = project
                }
            }
        } catch (_: CancellationException) {
            synchronized(playbackLock) {
                if (!provisional && arrangement === owner && owner.pausedFrame != null) owner.project = project
            }
        }
        return JSONObject.NULL
    }

    private fun stopPlayback() {
        playbackGeneration.incrementAndGet()
        synchronized(playbackLock) {
            audio.pause()
            arrangement = null
            auditionSourceId = null
            stopPlaybackService()
        }
    }

    private fun startPlaybackService(owner: Arrangement) {
        if (foregroundServiceRequested || !hostResumed) return
        foregroundServiceRequested = TapeCutPlaybackService.start(
            context,
            snapshot = { remoteSnapshot(owner) },
            play = { attempt, completion -> remotePlay(owner, attempt, completion) },
            pause = { remotePause(owner) },
            stop = { synchronized(playbackLock) { if (arrangement === owner) stopPlayback() } },
        )
    }

    private fun remoteSnapshot(owner: Arrangement): TapeCutPlaybackService.Snapshot? = synchronized(playbackLock) {
        if (arrangement !== owner || !background) return@synchronized null
        val state = audio.state()
        if (state.playing) TapeCutPlaybackService.Snapshot(state.frame, true)
        else owner.pausedFrame?.let { TapeCutPlaybackService.Snapshot(it, false) }
    }

    private fun remotePause(owner: Arrangement) {
        synchronized(playbackLock) {
            if (arrangement !== owner || !background) return
            playbackGeneration.incrementAndGet()
            if (audio.state().playing) owner.pausedFrame = audio.pause()
        }
    }

    private fun remotePlay(
        owner: Arrangement,
        attempt: TapeCutPlaybackService.ResumeAttempt,
        completion: (Boolean) -> Unit,
    ) {
        val generation = playbackGeneration.get()
        playbackIo.execute {
            val started = runCatching {
                // AudioService can observe the foreground state after ActivityManager acknowledges it.
                // Retry only this explicit remote command and only during the original media action.
                val delays = longArrayOf(0, 100, 250)
                for ((index, delay) in delays.withIndex()) {
                    if (delay > 0) Thread.sleep(delay)
                    try {
                        return@runCatching resumeFromMediaSession(owner, generation, attempt)
                    } catch (failure: PlaybackFocusUnavailable) {
                        if (index == delays.lastIndex) throw failure
                    }
                }
                false
            }.getOrDefault(false)
            completion(started)
        }
    }

    private fun resumeFromMediaSession(
        owner: Arrangement,
        generation: Long,
        attempt: TapeCutPlaybackService.ResumeAttempt,
    ): Boolean {
        val checkCurrent = {
            attempt.check()
            synchronized(playbackLock) {
                if (arrangement !== owner || !background || !foregroundServiceRequested ||
                    generation != playbackGeneration.get()
                ) throw CancellationException()
            }
        }
        val (project, position) = synchronized(playbackLock) {
            checkCurrent()
            owner.project to (owner.pausedFrame ?: return false)
        }
        val loop = project.optJSONObject("loop").takeIf { owner.loopRequested }
        val loopStart = loop?.getLong("start")
        val end = loop?.getLong("end") ?: arrangementEnd(project)
        val start = when {
            loopStart != null && position !in loopStart until end -> loopStart
            position >= end -> 0L
            else -> position
        }
        if (end <= start) return false
        return withPcm(project, checkCurrent) { plan, retainSources ->
            synchronized(playbackLock) {
                checkCurrent()
                if (owner.pausedFrame != position) return@synchronized false
                audio.play(plan, start, end, loop != null,
                    loopStartFrame = loopStart ?: start, retainSources = retainSources)
                try {
                    attempt.check()
                } catch (failure: CancellationException) {
                    audio.pause()
                    throw failure
                }
                owner.pausedFrame = null
                true
            }
        }
    }

    private fun stopPlaybackService() {
        if (!foregroundServiceRequested) return
        foregroundServiceRequested = false
        TapeCutPlaybackService.stop()
    }

    private fun selectionPlan(id: String, start: Long, end: Long, boundaryRamp: Boolean): JSONObject {
        val source = checkNotNull(storage.metadata(id)) { "Audio for this source is unavailable." }
        require(start >= 0 && end > start && end <= source.getLong("frames")) { "Choose a valid source range." }
        val track = JSONObject().put("id", "source-selection").put("gain", 1)
        val ramp = if (boundaryRamp) minOf((end - start) / 2, 240) else 0L
        val clip = JSONObject().put("id", "source-selection-clip").put("sourceId", id)
            .put("trackId", "source-selection").put("start", 0L).put("inFrame", start).put("outFrame", end)
            .put("gain", 1).put("fadeIn", ramp).put("fadeOut", ramp)
        return JSONObject().put("masterGain", 1).put("tracks", JSONArray().put(track))
            .put("sources", JSONArray().put(source)).put("clips", JSONArray().put(clip))
    }

    private fun usedSources(project: JSONObject): JSONArray {
        val sources = project.getJSONArray("sources")
        val clips = project.getJSONArray("clips")
        val used = (0 until clips.length()).map { clips.getJSONObject(it).getString("sourceId") }.toSet()
        val selected = JSONArray()
        repeat(sources.length()) { i ->
            val source = sources.getJSONObject(i)
            if (source.getString("id") in used) selected.put(source)
        }
        return selected
    }

    private fun <T> withPcm(
        project: JSONObject,
        checkCancellation: () -> Unit = {},
        action: (JSONObject, () -> Closeable) -> T,
    ): T {
        val plan = JSONObject(project.toString())
        val sources = usedSources(plan)
        val ids = (0 until sources.length()).map { i ->
            checkCancellation()
            val source = sources.getJSONObject(i)
            val id = source.getString("id")
            val metadata = checkNotNull(storage.metadata(id)) { "Audio for this source is unavailable." }
            require(metadata.getLong("frames") == source.getLong("frames")) {
                "Stored audio and the source metadata do not match."
            }
            id
        }
        return storage.withRenderSources(ids, checkCancellation) { prepared ->
            ids.forEachIndexed { i, id -> prepared.getValue(id).putInto(sources.getJSONObject(i)) }
            checkCancellation()
            action(plan.put("sources", sources)) { storage.retainRenderSources(ids) }
        }
    }

    private fun arrangementEnd(project: JSONObject): Long {
        val clips = project.getJSONArray("clips")
        return (0 until clips.length()).maxOfOrNull {
            val clip = clips.getJSONObject(it)
            Math.addExact(clip.getLong("start"), clip.getLong("outFrame") - clip.getLong("inFrame"))
        } ?: 0L
    }

    private fun transport(): JSONObject = synchronized(playbackLock) {
        val state = audio.state()
        val current = arrangement
        val result = JSONObject().put("playing", state.playing).put("frame", state.frame).put("monotonicMs", state.monotonicMs)
            .put("peak", state.peak.toDouble()).put("trackPeaks", JSONObject(state.trackPeaks))
            .put("stereoPeak", JSONArray(state.stereoPeak)).put("trackStereoPeaks", JSONObject(state.trackStereoPeaks))
            .putOpt("message", state.error)
        if (current != null && state.playing && state.projectRevision != null) {
            result.put("projectId", current.id).put("projectRevision", state.projectRevision).put("loop", state.looping)
        } else if (current != null && current.pausedFrame != null) {
            result.put("projectId", current.id).put("projectRevision", current.project.getLong("revision"))
                .put("loop", current.loop() != null).put("frame", current.pausedFrame)
        }
        result
    }

    private fun enqueueRender(payload: JSONObject, promise: Promise) {
        val id = ExportRecovery.key(payload)
        val key = ExportRecovery.requestKey(payload)
        synchronized(exportLock) {
            check(!exportClosed) { "TapeCut closed before starting the export." }
            val active = runningExport
            if (active != null) {
                check(active.requestKey == key && !active.cancelled) { "Finish or cancel the running export first." }
                active.receipts.add(promise)
                if (active.aliases.add(id)) active.workspace?.let { work ->
                    // Match the existing export receipt without starting a second renderer.
                    stateIo.execute { runCatching { exportRecovery.registerAlias(id, work) } }
                }
                return
            }
            val job = RenderJob(key, id, promise)
            runningExport = job
            if (Build.VERSION.SDK_INT >= 35 && hostResumed) {
                val ticket = TapeCutExportService.Ticket(id, { job.progress }, {
                    synchronized(exportLock) { job.cancel() }
                }, {
                    synchronized(exportLock) { if (!job.finalizing) job.interrupted = true }
                })
                job.service = ticket
                TapeCutExportService.begin(context, ticket)
            }
            exportIo.execute {
                synchronized(exportLock) { job.worker = Thread.currentThread() }
                val result = runCatching { render(payload, id, job) }
                val receipts = synchronized(exportLock) {
                    if (Build.VERSION.SDK_INT >= 35) job.service?.finish()
                    runningExport = null
                    job.worker = null
                    job.receipts.toList()
                }
                receipts.forEach { receipt ->
                    result.fold(
                        { resolve(receipt, it) },
                        { failure -> fail(receipt, failure as? Exception ?: IllegalStateException("The native renderer stopped.", failure)) },
                    )
                }
            }
        }
    }

    private fun render(payload: JSONObject, id: String, job: RenderJob): JSONObject {
        var workspace: ExportRecovery.Workspace? = null
        try {
            job.checkCancellation()
            val format = payload.getString("format")
            val mp3 = format == "mp3"
            require(format == "wav" || (mp3 && Mp3Encoder.available)) {
                "This export format is unavailable. Select WAV."
            }
            val project = payload.getJSONObject("project")
            val scope = payload.getString("scope")
            require(scope in listOf("project", "loop", "selection")) { "Choose a valid export range." }
            val start = payload.getLong("start")
            val end = payload.getLong("end")
            require(start >= 0 && end > start) { "Choose a valid export range." }
            val selection = scope == "selection"
            val plan = if (selection) selectionPlan(payload.getString("sourceId"), start, end, true) else project
            val name = payload.optString("name", "TapeCut")
                .replace(Regex("\\.(wav|mp3)$", RegexOption.IGNORE_CASE), "").ifBlank { "TapeCut" }
            val work = exportRecovery.begin(id, payload, usedSources(plan), "$name.$format", end - start, project.optLong("revision"))
            workspace = work
            val waitingAliases = synchronized(exportLock) {
                job.workspace = work
                job.aliases.filterNot { it == id }
            }
            waitingAliases.forEach { exportRecovery.registerAlias(it, work) }
            job.checkCancellation()
            work.completed()?.let { result ->
                work.cleanWork()
                exportRecovery.write(work, "complete", 1.0)
                return result
            }
            val normalize = work.normalize
            if (!work.readyWave()) {
                job.stage = "preparing"
                withPcm(plan, job::checkCancellation) { prepared, _ ->
                    job.stage = if (normalize) "measuring" else "rendering"
                    exportRecovery.write(work, job.stage, 0.0)
                    work.appliedGain = audio.render(
                        prepared, if (selection) 0 else start, if (selection) end - start else end,
                        normalize, work.wave, ceilingDb = if (mp3) -1.5 else -1.0,
                        checkpointPath = work.checkpoint, checkpointKey = work.key,
                    ) { progress ->
                        job.checkCancellation()
                        if (!normalize || progress >= 0.5) job.stage = "rendering"
                        job.progress = progress.coerceIn(0.0, 1.0) * if (mp3) 0.75 else 0.98
                    }
                }
                check(work.readyWave()) { "TapeCut could not verify the rendered audio." }
            }
            if (work.peaks == null) {
                val waveform = requireNotNull(com.tapecut.audio.AudioDecoder.directSource(work.wave, 0))
                val bins = FloatArray(minOf(128L, waveform.frames).toInt())
                waveform.open().use { reader -> reader.measure(bins) { job.checkCancellation() } }
                work.peaks = JSONArray(bins.map { it.toDouble() })
                exportRecovery.write(work, "rendering", job.progress)
            }
            val finalSource = if (mp3) {
                job.checkCancellation()
                job.stage = "encoding"
                job.progress = 0.75
                exportRecovery.write(work, job.stage, job.progress)
                Mp3Encoder.encode(work.wave, work.mp3, payload.optInt("kbps", 192)) { progress ->
                    job.checkCancellation()
                    job.progress = 0.75 + progress.coerceIn(0.0, 1.0) * 0.23
                }
                FileOutputStream(work.mp3, true).use { it.fd.sync() }
                work.mp3
            } else work.wave
            synchronized(exportLock) {
                job.checkCancellation()
                job.finalizing = true
            }
            job.stage = "finalizing"
            exportRecovery.write(work, job.stage, job.progress)
            check(finalSource.renameTo(work.destination)) { "TapeCut could not finish saving the rendered audio." }
            val result = checkNotNull(work.completed()) { "TapeCut could not verify the completed export." }
            work.cleanWork()
            exportRecovery.write(work, "complete", 1.0)
            job.stage = "complete"
            job.progress = 1.0
            return result
        } catch (failure: Exception) {
            if (job.interrupted) {
                workspace?.let { work ->
                    work.mp3.delete()
                    exportRecovery.write(work, "interrupted", job.progress)
                }
                throw failure
            }
            job.stage = if (job.cancelled || failure is CancellationException) "cancelled" else "failed"
            workspace?.let { work ->
                if (work.completed() == null) {
                    work.destination.delete()
                    work.cleanWork()
                    runCatching { exportRecovery.write(work, job.stage, job.progress) }
                }
            }
            if (job.cancelled && failure !is CancellationException) {
                throw CancellationException("Export cancelled.").apply { initCause(failure) }
            }
            throw failure
        }
    }

    private fun describe(job: RenderJob): JSONObject = JSONObject()
        .put("stage", job.stage).put("progress", job.progress)
        .put("backgroundActive", Build.VERSION.SDK_INT >= 35 && job.service?.foreground == true)

    private fun openMediaIntent(video: Boolean, multiple: Boolean): Intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
        .addCategory(Intent.CATEGORY_OPENABLE)
        .setType(if (video) "video/*" else "*/*")
        .putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
        .also { if (!video) it.putExtra(Intent.EXTRA_MIME_TYPES, arrayOf("audio/*", "video/*")) }

    private fun launchPicker(
        request: Int,
        intent: Intent,
        promise: Promise,
        file: File? = null,
        sourceId: String? = null,
        importRun: ImportJobs.Run? = null,
        maxItems: Int = MAX_INCOMING_ITEMS,
    ) {
        check(picker == null && share == null) { "Finish the open file dialog before starting another action." }
        val activity = checkNotNull(context.currentActivity) { "Open TapeCut before choosing a file." }
        picker = Picker(request, promise, file, sourceId, importRun, maxItems)
        try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(intent, request)
        } catch (failure: Exception) {
            picker = null
            throw failure
        }
    }

    private fun selectedUris(intent: Intent): List<Uri> = buildList {
        intent.clipData?.let { clips ->
            repeat(clips.itemCount) { i -> clips.getItemAt(i).uri?.let(::add) }
        }
        intent.data?.let(::add)
    }.distinct()

    private fun importUris(uris: List<Uri>, run: ImportJobs.Run, maxItems: Int): Any {
        val results = JSONArray()
        var firstFailure: Exception? = null
        try {
            require(uris.size <= maxItems) { "Choose up to $maxItems audio or video files for this project." }
            val items = run.install(uris.size)
            uris.zip(items).forEach { (uri, item) ->
                var committed: JSONObject? = null
                try {
                    run.check(item)
                    run.update(item, "Waiting for provider")
                    val content = checkContentUri(uri)
                    val (name, bytes) = importDetails(content, item)
                    run.name(item, name)
                    run.check(item)
                    val type = mime(content)
                    val descriptor = checkNotNull(context.contentResolver.openAssetFileDescriptor(content, "r", item.provider)) {
                        "This file is unavailable. Download it from its provider and try again."
                    }
                    val source = descriptor.use { asset ->
                        asset.createInputStream().use { input ->
                            item.provider.setOnCancelListener { runCatching { input.close() } }
                            try {
                                storage.store(input, name, type, expectedBytes = bytes ?: asset.length.takeIf { it > 0 },
                                    checkCancelled = { run.check(item) }, progress = { stage, fraction ->
                                        run.update(item, stage, fraction)
                                    }).also { committed = it }
                            } finally {
                                item.provider.setOnCancelListener(null)
                            }
                        }
                    }
                    if (run.complete(item)) results.put(source)
                    else storage.remove(source.getString("id"))
                } catch (failure: Exception) {
                    committed?.let { storage.remove(it.getString("id")) }
                    if (run.fail(item, failureMessage(failure)) && firstFailure == null) firstFailure = failure
                }
            }
        } finally {
            run.finish()
        }
        if (results.length() > 0) return results
        firstFailure?.let { throw it }
        return JSONObject.NULL
    }

    private fun importDetails(uri: Uri, item: ImportJobs.Run.Item): Pair<String, Long?> {
        val columns = arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE)
        val result = context.contentResolver.query(uri, columns, null, null, null, item.provider)?.use { cursor ->
            if (!cursor.moveToFirst()) return@use null
            val nameColumn = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            val sizeColumn = cursor.getColumnIndex(OpenableColumns.SIZE)
            val name = if (nameColumn >= 0) cursor.getString(nameColumn)?.take(255)?.takeIf { it.isNotBlank() } else null
            val size = if (sizeColumn >= 0 && !cursor.isNull(sizeColumn)) cursor.getLong(sizeColumn).takeIf { it > 0 } else null
            (name ?: "Imported media") to size
        }
        return result ?: ("Imported media" to null)
    }

    private fun createDemo(): JSONArray {
        val results = JSONArray()
        try {
            for (filename in DemoAudio.filenames) {
                context.assets.open(filename).use { input ->
                    results.put(storage.store(input, filename, "audio/mpeg"))
                }
            }
            return results
        } catch (failure: Exception) {
            repeat(results.length()) { storage.remove(results.getJSONObject(it).getString("id")) }
            throw failure
        }
    }

    private fun open(uri: Uri) = checkNotNull(context.contentResolver.openInputStream(checkContentUri(uri))) {
        "This file is unavailable. Download it from its provider and try again."
    }

    private fun checkContentUri(uri: Uri): Uri {
        require(uri.scheme == "content") { "Choose a file from an Android file provider." }
        return uri
    }

    private fun mime(uri: Uri): String? = context.contentResolver.getType(checkContentUri(uri))

    private fun displayName(uri: Uri): String =
        context.contentResolver.query(checkContentUri(uri), arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { cursor -> if (cursor.moveToFirst()) cursor.getString(0) else null }
            ?.take(255)?.takeIf { it.isNotBlank() } ?: "Imported media"

    private fun mimeFor(file: File) = when (file.extension.lowercase()) {
        "wav" -> "audio/wav"
        "mp3" -> "audio/mpeg"
        "tapecut" -> BUNDLE_MIME
        else -> "application/octet-stream"
    }

    private fun saveToProvider(uri: Uri, file: File): Boolean {
        val target = checkContentUri(uri)
        val resolver = context.contentResolver
        try {
            val output = checkNotNull(resolver.openOutputStream(target, "wt")) {
                "The selected file provider could not save this export."
            }
            output.use { stream ->
                val bytes = file.inputStream().use { it.copyTo(stream, 128 * 1024) }
                check(bytes == file.length()) { "This export changed before TapeCut could save it." }
            }
            return true
        } catch (failure: Exception) {
            throw java.io.IOException(
                "Could not save to this location. Choose another location. Your export is still available.",
                failure,
            )
        }
    }

    private fun shareArtifact(file: File, promise: Promise) {
        check(share == null && picker == null) { "Finish the open file dialog before starting another action." }
        val activity = checkNotNull(context.currentActivity) { "Open TapeCut before sharing the export." }
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.exports", file)
        val outbound = Intent(Intent.ACTION_SEND).setType(mimeFor(file))
            .putExtra(Intent.EXTRA_STREAM, uri)
            .apply {
                clipData = ClipData.newUri(context.contentResolver, file.name, uri)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        val action = "${context.packageName}.SHARE.${UUID.randomUUID()}"
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(receivedContext: Context, intent: Intent) {
                if (intent.action == action) finishShare(true)
            }
        }
        val callback = PendingIntent.getBroadcast(
            context, SHARE_REQUEST, Intent(action).setPackage(context.packageName),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_ONE_SHOT,
        )
        if (Build.VERSION.SDK_INT >= 33) {
            context.registerReceiver(receiver, IntentFilter(action), Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            context.registerReceiver(receiver, IntentFilter(action))
        }
        share = Share(promise, callback, receiver)
        try {
            @Suppress("DEPRECATION")
            activity.startActivityForResult(Intent.createChooser(outbound, null, callback.intentSender), SHARE_REQUEST)
        } catch (failure: Exception) {
            clearShare()
            throw failure
        }
    }

    private fun clearShare(): Share? {
        val active = share ?: return null
        share = null
        active.callback.cancel()
        context.unregisterReceiver(active.receiver)
        return active
    }

    private fun finishShare(selected: Boolean) {
        clearShare()?.let { resolve(it.promise, selected) }
    }

    @Suppress("DEPRECATION")
    private fun acceptIncoming(intent: Intent) {
        val uris = runCatching {
            val explicit = when (intent.action) {
                Intent.ACTION_SEND -> listOfNotNull(intent.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
                Intent.ACTION_SEND_MULTIPLE -> intent.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM).orEmpty()
                Intent.ACTION_VIEW -> emptyList()
                else -> return
            }
            (explicit + selectedUris(intent)).filter { it.scheme == "content" }.distinct()
        }.getOrDefault(emptyList())
        if (uris.isEmpty() || uris.size > MAX_INCOMING_ITEMS || intent.hasExtra(INCOMING_TOKEN)) return
        val token = UUID.randomUUID().toString()
        intent.putExtra(INCOMING_TOKEN, token)
        val bundle = intent.type == BUNDLE_MIME
        io.execute { stageIncoming(token, uris, bundle) }
    }

    private fun stageIncoming(token: String, uris: List<Uri>, claimedBundle: Boolean) {
        val folder = File(storage.inbox, token)
        check(folder.mkdirs()) { "TapeCut could not create an import folder." }
        val items = JSONArray()
        try {
            uris.forEachIndexed { index, uri ->
                val name = displayName(uri)
                items.put(JSONObject().put("name", name).putOpt("mimeType", mime(uri)))
                open(uri).use { TapeCutStorage.copy(it, File(folder, "item-$index"), TapeCutStorage.MAX_ORIGINAL_BYTES) }
            }
            val first = items.getJSONObject(0).getString("name")
            val kind = if (uris.size == 1 && (claimedBundle || first.endsWith(".tapecut", ignoreCase = true))) {
                "bundle"
            } else "media"
            val manifest = JSONObject().put("token", token).put("kind", kind).put("items", items)
                .put("name", if (uris.size == 1) first else "${uris.size} shared files")
            storage.writeDocument(File(folder, "incoming.json"), manifest)
        } catch (failure: Exception) {
            folder.deleteRecursively()
            folder.mkdirs()
            storage.writeDocument(
                File(folder, "incoming.json"),
                JSONObject().put("name", "Shared file unavailable").put("kind", "media")
                    .put("token", token).put("error", "Share the file with TapeCut again."),
            )
        }
    }

    private fun nextIncoming(): Any = storage.inbox.listFiles().orEmpty()
        .sortedBy { it.lastModified() }.firstNotNullOfOrNull { folder ->
            runCatching { JSONObject(File(folder, "incoming.json").readText()).apply { remove("items") } }.getOrNull()
        } ?: JSONObject.NULL

    private fun importIncoming(token: String): Any {
        val folder = File(storage.inbox, TapeCutStorage.checkedId(token))
        val manifest = JSONObject(File(folder, "incoming.json").readText())
        if (manifest.has("error")) error(manifest.getString("error"))
        // A process may stop after this reply and before the editor commits the receipt.
        // Reuse the prepared IDs and retain the incoming original until explicit dismissal.
        val receipt = android.util.AtomicFile(File(folder, "prepared.json"))
        if (receipt.baseFile.exists() || File(folder, "prepared.json.bak").exists()) {
            return JSONObject(receipt.readFully().toString(Charsets.UTF_8)).get("result")
        }
        if (manifest.getString("kind") == "bundle") {
            val result = portable.importBundle(File(folder, "item-0").inputStream())
            storage.writeDocument(receipt.baseFile, JSONObject().put("result", result))
            return result
        }
        val items = manifest.getJSONArray("items")
        val results = JSONArray()
        try {
            repeat(items.length()) { i ->
                val item = items.getJSONObject(i)
                File(folder, "item-$i").inputStream().use {
                    results.put(storage.store(it, item.getString("name"), item.optString("mimeType")))
                }
            }
            storage.writeDocument(receipt.baseFile, JSONObject().put("result", results))
            return results
        } catch (failure: Exception) {
            repeat(results.length()) { storage.remove(results.getJSONObject(it).getString("id")) }
            throw failure
        }
    }

    private fun submitPlayback(promise: Promise, task: () -> Any) {
        playbackIo.execute {
            handle(promise) {
                val result = try { task() } catch (_: CancellationException) { JSONObject.NULL }
                resolve(promise, result)
            }
        }
    }

    private fun submit(promise: Promise, task: () -> Any) {
        io.execute { handle(promise) { resolve(promise, task()) } }
    }

    private inline fun handle(promise: Promise, task: () -> Unit) {
        try {
            task()
        } catch (failure: Exception) {
            fail(promise, failure)
        }
    }

    private fun resolve(promise: Promise, value: Any) {
        promise.resolve(value.toString())
    }

    private fun fail(promise: Promise, failure: Exception) {
        val code = if (failure is CancellationException) "TAPECUT_CANCELLED" else "TAPECUT_ANDROID"
        promise.reject(code, failureMessage(failure))
    }

    private fun failureMessage(failure: Exception): String = when (failure) {
        is SecurityException -> "TapeCut lost access to this file. Choose it again."
        is java.io.FileNotFoundException -> "This file is unavailable. Choose it again."
        else -> failure.message ?: "TapeCut could not finish this action."
    }

    companion object {
        const val NAME = "TapeCutNative"
        private const val MEDIA_REQUEST = 0x5420
        private const val BUNDLE_REQUEST = 0x5421
        private const val SAVE_REQUEST = 0x5422
        private const val SHARE_REQUEST = 0x5423
        private const val RELINK_REQUEST = 0x5424
        private const val MAX_INCOMING_ITEMS = 16
        private const val INCOMING_TOKEN = "com.tapecut.INCOMING_TOKEN"
        private const val BUNDLE_MIME = "application/x-tapecut"
    }
}
