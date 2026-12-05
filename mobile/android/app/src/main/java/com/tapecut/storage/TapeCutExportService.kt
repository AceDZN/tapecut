package com.tapecut.storage

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.annotation.RequiresApi
import com.tapecut.MainActivity
import java.util.concurrent.atomic.AtomicReference

/** An API 35 media-processing service for a render started in the foreground. */
@RequiresApi(35)
class TapeCutExportService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private lateinit var notifications: NotificationManager
    private var lastPercent = -1
    private var current: Ticket? = null
    private val refresh = object : Runnable {
        override fun run() {
            val ticket = active.get()
            if (ticket == null) {
                stopForeground(STOP_FOREGROUND_REMOVE)
                stopSelf()
                return
            }
            val percent = (ticket.progress() * 100).toInt().coerceIn(0, 100)
            if (ticket !== current || percent != lastPercent) {
                if (checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) {
                    notifications.notify(NOTIFICATION, notification(ticket, percent))
                }
                lastPercent = percent
                current = ticket
            }
            handler.postDelayed(this, 500)
        }
    }

    override fun onCreate() {
        super.onCreate()
        notifications = getSystemService(NotificationManager::class.java)
        notifications.createNotificationChannel(NotificationChannel(CHANNEL, "Audio exports", NotificationManager.IMPORTANCE_LOW))
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val ticket = active.get()
        if (intent?.action == CANCEL) {
            if (ticket != null && ticket.id == intent.data?.lastPathSegment) ticket.cancel()
            if (ticket == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        // Even a short render may finish before Android delivers the original start.
        try {
            startForeground(NOTIFICATION, notification(ticket, 0), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROCESSING)
        } catch (failure: RuntimeException) {
            ticket?.foreground = false
            stopSelf(startId)
            return START_NOT_STICKY
        }
        ticket?.foreground = true
        handler.removeCallbacks(refresh)
        handler.post(refresh)
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        active.getAndSet(null)?.let {
            it.foreground = false
            it.interrupt()
        }
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        current?.foreground = false
        handler.removeCallbacks(refresh)
        stopForeground(STOP_FOREGROUND_REMOVE)
        super.onDestroy()
    }

    private fun notification(ticket: Ticket?, percent: Int): Notification {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val builder = Notification.Builder(this, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setContentTitle("Export in progress")
            .setVisibility(Notification.VISIBILITY_PUBLIC).setOnlyAlertOnce(true).setOngoing(true)
            .setProgress(100, percent, percent == 0).setContentIntent(open)
        if (ticket != null) {
            val cancel = Intent(this, TapeCutExportService::class.java).setAction(CANCEL)
                .setData(Uri.Builder().scheme("tapecut").authority("export").appendPath(ticket.id).build())
            builder.addAction(Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Cancel export",
                PendingIntent.getService(this, 0, cancel, PendingIntent.FLAG_IMMUTABLE)).build())
        }
        return builder.build()
    }

    internal class Ticket(val id: String, val progress: () -> Double, val cancel: () -> Unit, val interrupt: () -> Unit) {
        @Volatile var foreground = false
        fun finish() { active.compareAndSet(this, null) }
    }

    companion object {
        private const val CHANNEL = "tapecut-export"
        private const val NOTIFICATION = 0x5444
        private const val CANCEL = "com.tapecut.CANCEL_EXPORT"
        private val active = AtomicReference<Ticket?>()

        internal fun begin(context: Context, ticket: Ticket) {
            if (Build.VERSION.SDK_INT < 35) return
            active.set(ticket)
            try {
                context.startForegroundService(Intent(context, TapeCutExportService::class.java))
            } catch (failure: RuntimeException) {
                ticket.finish()
            }
        }
    }
}
