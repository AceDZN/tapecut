package com.tapecut.storage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.Uri
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.SystemClock
import com.tapecut.MainActivity
import java.util.UUID
import java.util.concurrent.CancellationException
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Runs only during arrangement playback and explicit remote Play startup. */
class TapeCutPlaybackService : Service() {
    data class Snapshot(val frame: Long, val playing: Boolean)

    internal class ResumeAttempt(timeoutMs: Long) {
        private val deadline = SystemClock.elapsedRealtime() + timeoutMs
        private val cancelled = AtomicBoolean()
        fun expired() = SystemClock.elapsedRealtime() >= deadline
        fun cancel() { cancelled.set(true) }
        fun check() {
            if (cancelled.get() || expired()) throw CancellationException("Media Play was superseded.")
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val action = intent?.action
        val owner = current.get()
        val host = control
        val matches = owner != null && owner.id == intent?.getStringExtra(LEASE_EXTRA)
        when (action) {
            ACTION_PAUSE, ACTION_STOP -> {
                if (matches && host != null && host.owner === owner) {
                    if (action == ACTION_PAUSE) host.pause() else host.close()
                }
                if (host?.service !== this) stopSelf(startId)
            }
            ACTION_PLAY -> {
                if (matches && host != null && host.owner === owner) host.attach(this, resume = true)
                else if (host?.service !== this) acknowledgeAbandonedStart(startId)
            }
            else -> {
                if (owner?.snapshot?.invoke() == null) acknowledgeAbandonedStart(startId)
                else {
                    if (host?.owner !== owner) {
                        host?.let { it.close(stopService = it.service !== this) }
                        control = MediaControl(applicationContext, owner)
                    }
                    control?.attach(this, resume = false)
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        control?.detach(this)
        super.onDestroy()
    }

    private fun promote(notification: Notification, id: Int = NOTIFICATION) {
        startForeground(id, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
    }

    private fun finishKeepingControls() {
        stopForeground(STOP_FOREGROUND_DETACH)
        stopSelf()
    }

    private fun finishAndRemoveNotification() {
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun acknowledgeAbandonedStart(startId: Int) {
        // A foreground start can race with Stop or a tap on an already replaced notification.
        ensureNotificationChannel(this)
        promote(notificationBuilder(this).build(), NOTIFICATION + 1)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf(startId)
    }

    private data class Lease(
        val id: String,
        val snapshot: () -> Snapshot?,
        val play: (ResumeAttempt, (Boolean) -> Unit) -> Unit,
        val pause: () -> Unit,
        val stop: () -> Unit,
    )

    /** Actual playback owns a foreground Service. A paused process retains just the media controls. */
    private class MediaControl(private val context: Context, val owner: Lease) {
        private val notifications = ensureNotificationChannel(context)
        private val session = MediaSession(context, "TapeCut").apply {
            setSessionActivity(openEditor(context))
            setMetadata(mediaMetadata(false))
            setCallback(object : MediaSession.Callback() {
                override fun onPlay() = requestResume()
                override fun onPause() = pause()
                override fun onStop() = close()
            }, handler)
            isActive = true
        }
        var service: TapeCutPlaybackService? = null
            private set
        private var retiringService = false
        private var resumeAfterRetirement = false
        private var attempt: ResumeAttempt? = null
        private val resuming get() = attempt != null
        private var pausedAt: Long? = null
        private var visiblePlaying: Boolean? = null
        private var closed = false
        private var resumeFailed = false
        private val refreshTask = Runnable(::refresh)

        fun attach(service: TapeCutPlaybackService, resume: Boolean) {
            this.service = service
            retiringService = false
            val snapshot = owner.snapshot()
            val playing = snapshot?.playing == true
            if (resume) showResumeFailure(false)
            service.promote(notification(playing))
            visiblePlaying = playing
            if (snapshot == null) {
                close()
                return
            }
            if (resume && !snapshot.playing && !resuming) {
                val request = ResumeAttempt(RESUME_TIMEOUT_MS)
                pausedAt = SystemClock.elapsedRealtime()
                attempt = request
                handler.postDelayed({
                    if (isCurrent() && attempt === request && this.service === service) {
                        owner.play(request) { started ->
                            handler.post {
                                if (!isCurrent() || attempt !== request || this.service !== service) return@post
                                attempt = null
                                if (started) pausedAt = null
                                else showResumeFailure(true)
                                refresh()
                            }
                        }
                    }
                }, FOREGROUND_SETTLE_MS)
            }
            refresh()
        }

        fun detach(service: TapeCutPlaybackService) {
            if (this.service !== service) return
            this.service = null
            if (!retiringService) {
                close()
                return
            }
            retiringService = false
            if (resumeAfterRetirement) {
                resumeAfterRetirement = false
                requestResume()
            }
        }

        fun pause() {
            if (!isCurrent()) return
            cancelAttempt()
            resumeAfterRetirement = false
            owner.pause()
            refresh()
        }

        fun close(stopService: Boolean = true) {
            if (closed) return
            closed = true
            cancelAttempt()
            handler.removeCallbacks(refreshTask)
            session.release()
            if (stopService) service?.finishAndRemoveNotification()
            service = null
            notifications.cancel(NOTIFICATION)
            if (control === this) control = null
            if (current.compareAndSet(owner, null)) owner.stop()
        }

        private fun requestResume() {
            if (!isCurrent() || resuming || owner.snapshot()?.playing != false) return
            if (retiringService) {
                resumeAfterRetirement = true
                return
            }
            if (pausedAt?.let { SystemClock.elapsedRealtime() - it >= PAUSE_TIMEOUT_MS } == true) {
                close()
                return
            }
            // MediaSession's user-initiated Play action grants this fresh FGS start even if
            // the editor is hidden. A previous Service's detached notification isn't enough.
            try {
                context.startForegroundService(actionIntent(context, owner, ACTION_PLAY))
            } catch (_: RuntimeException) {
                showResumeFailure(true)
                refresh()
            }
        }

        private fun showResumeFailure(failed: Boolean) {
            if (resumeFailed == failed) return
            resumeFailed = failed
            visiblePlaying = null
            session.setMetadata(mediaMetadata(failed))
        }

        private fun refresh() {
            handler.removeCallbacks(refreshTask)
            if (!isCurrent()) {
                close()
                return
            }
            val snapshot = owner.snapshot()
            val now = SystemClock.elapsedRealtime()
            if (snapshot == null) {
                close()
                return
            }
            if (attempt?.expired() == true) {
                cancelAttempt()
                if (!snapshot.playing) showResumeFailure(true)
            }
            publish(snapshot)
            if (snapshot.playing != visiblePlaying) {
                notifications.notify(NOTIFICATION, notification(snapshot.playing))
                visiblePlaying = snapshot.playing
            }
            if (snapshot.playing || resuming) {
                if (snapshot.playing) pausedAt = null
                handler.postDelayed(refreshTask, 250)
            } else {
                val start = pausedAt ?: now.also { pausedAt = it }
                val remaining = PAUSE_TIMEOUT_MS - (now - start)
                if (remaining <= 0) {
                    close()
                    return
                }
                if (!retiringService) service?.let {
                    retiringService = true
                    it.finishKeepingControls()
                }
                handler.postDelayed(refreshTask, remaining)
            }
        }

        private fun cancelAttempt() {
            attempt?.cancel()
            attempt = null
        }

        private fun isCurrent() = !closed && current.get() === owner && control === this

        private fun publish(snapshot: Snapshot) {
            val state = when {
                snapshot.playing -> PlaybackState.STATE_PLAYING
                resuming -> PlaybackState.STATE_BUFFERING
                else -> PlaybackState.STATE_PAUSED
            }
            val actions = PlaybackState.ACTION_STOP or PlaybackState.ACTION_PLAY_PAUSE or
                if (snapshot.playing) PlaybackState.ACTION_PAUSE else PlaybackState.ACTION_PLAY
            session.setPlaybackState(
                PlaybackState.Builder().setActions(actions)
                    .setState(state, snapshot.frame / 48, if (snapshot.playing) 1f else 0f).build(),
            )
        }

        private fun notification(playing: Boolean): Notification {
            val intent = actionIntent(context, owner, if (playing) ACTION_PAUSE else ACTION_PLAY)
            val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
            val pending = if (playing) PendingIntent.getService(context, 1, intent, flags)
                else PendingIntent.getForegroundService(context, 2, intent, flags)
            val icon = if (playing) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
            val builder = notificationBuilder(context).setOngoing(playing)
                .setContentText(FG_RESUME_MESSAGE.takeIf { resumeFailed })
                .setStyle(Notification.MediaStyle().setMediaSession(session.sessionToken).setShowActionsInCompactView(0))
                .addAction(Notification.Action.Builder(icon, if (playing) "Pause" else "Play", pending).build())
            if (!playing) builder.setDeleteIntent(
                PendingIntent.getService(context, 3, actionIntent(context, owner, ACTION_STOP), flags),
            )
            return builder.build()
        }
    }

    companion object {
        private const val CHANNEL = "tapecut-playback"
        private const val NOTIFICATION = 0x5443
        private const val ACTION_PLAY = "com.tapecut.PLAY_PLAYBACK"
        private const val ACTION_PAUSE = "com.tapecut.PAUSE_PLAYBACK"
        private const val ACTION_STOP = "com.tapecut.STOP_PLAYBACK"
        private const val FG_RESUME_MESSAGE = "Open TapeCut to resume"
        private const val LEASE_EXTRA = "com.tapecut.PLAYBACK_LEASE"
        private const val FOREGROUND_SETTLE_MS = 150L
        private const val PAUSE_TIMEOUT_MS = 5 * 60 * 1000L
        private const val RESUME_TIMEOUT_MS = 15_000L
        private val current = AtomicReference<Lease?>()
        private val handler = Handler(Looper.getMainLooper())
        private var control: MediaControl? = null

        internal fun start(
            context: Context,
            snapshot: () -> Snapshot?,
            play: (ResumeAttempt, (Boolean) -> Unit) -> Unit,
            pause: () -> Unit,
            stop: () -> Unit,
        ): Boolean {
            val owner = Lease(UUID.randomUUID().toString(), snapshot, play, pause, stop)
            current.set(owner)
            return try {
                context.startForegroundService(Intent(context, TapeCutPlaybackService::class.java))
                true
            } catch (failure: RuntimeException) {
                current.compareAndSet(owner, null)
                false
            }
        }

        fun stop() {
            val owner = current.getAndSet(null)
            handler.post { control?.takeIf { it.owner === owner }?.close() }
        }

        private fun actionIntent(context: Context, owner: Lease, action: String) =
            Intent(context, TapeCutPlaybackService::class.java).setAction(action)
                .setData(Uri.parse("tapecut://transport/${owner.id}/$action")).putExtra(LEASE_EXTRA, owner.id)

        private fun openEditor(context: Context): PendingIntent = PendingIntent.getActivity(
            context, 0,
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        private fun mediaMetadata(failed: Boolean): MediaMetadata = MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, "TapeCut playback").apply {
                if (failed) putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, FG_RESUME_MESSAGE)
            }.build()

        private fun notificationBuilder(context: Context) = Notification.Builder(context, CHANNEL)
            .setSmallIcon(android.R.drawable.ic_media_play)
            .setContentTitle("TapeCut playback")
            .setContentIntent(openEditor(context))
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setOnlyAlertOnce(true)

        private fun ensureNotificationChannel(context: Context): NotificationManager =
            checkNotNull(context.getSystemService(NotificationManager::class.java)).also {
                it.createNotificationChannel(
                    NotificationChannel(CHANNEL, "TapeCut playback", NotificationManager.IMPORTANCE_LOW),
                )
            }
    }
}
