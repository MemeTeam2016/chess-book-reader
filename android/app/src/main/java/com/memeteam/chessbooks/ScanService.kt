package com.memeteam.chessbooks

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

/**
 * Keeps the app running while it reads a book's diagrams, so the scan carries on
 * when the user switches to another app or turns the screen off. Without it
 * Android freezes the app soon after it leaves the screen.
 *
 * The scan itself still runs in the page's worker: this service only holds the
 * app in the foreground (with a progress notification, as Android requires) and
 * keeps the CPU awake. It stops when the last book is done, or when the app is
 * closed for good (swiped away), since the page doing the work is gone then.
 */
class ScanService : Service() {
    private var wake: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val n = notification(this, intent?.getStringExtra(EXTRA_TITLE) ?: "", intent?.getIntExtra(EXTRA_PERCENT, -1) ?: -1)
        if (Build.VERSION.SDK_INT >= 34) {
            startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE)
        } else {
            startForeground(ID, n)
        }
        instance = this
        holdAwake()
        return START_NOT_STICKY   // after the app is killed there is no page to scan in
    }

    // a time limit, renewed with every progress update, so a page that dies
    // without saying so can't keep the phone awake for long
    private fun holdAwake() {
        val w = wake ?: (getSystemService(POWER_SERVICE) as PowerManager)
            .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ChessBooks:scan").also { it.setReferenceCounted(false); wake = it }
        w.acquire(10 * 60 * 1000L)
    }

    override fun onTaskRemoved(rootIntent: Intent?) {
        stopSelf()
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        wake?.let { if (it.isHeld) it.release() }
        wake = null
        super.onDestroy()
    }

    companion object {
        private const val ID = 1
        private const val CHANNEL = "scan"
        private const val EXTRA_TITLE = "title"
        private const val EXTRA_PERCENT = "percent"
        @Volatile private var instance: ScanService? = null

        /** reading [title], [percent] done (-1: starting). Must first be called while the app is on screen. */
        fun update(ctx: Context, title: String, percent: Int) {
            instance?.let { s ->
                s.getSystemService(NotificationManager::class.java).notify(ID, notification(s, title, percent))
                s.holdAwake()
                return
            }
            try {
                ctx.startForegroundService(Intent(ctx, ScanService::class.java).putExtra(EXTRA_TITLE, title).putExtra(EXTRA_PERCENT, percent))
            } catch (e: Exception) {
                // Android won't start one while the app is in the background: the scan then goes on
                // whenever the app is open, as before
            }
        }

        fun stop(ctx: Context) {
            ctx.stopService(Intent(ctx, ScanService::class.java))
        }

        private fun notification(ctx: Context, title: String, percent: Int): Notification {
            val nm = ctx.getSystemService(NotificationManager::class.java)
            if (nm.getNotificationChannel(CHANNEL) == null) {
                nm.createNotificationChannel(NotificationChannel(CHANNEL, "Reading diagrams", NotificationManager.IMPORTANCE_LOW).apply {
                    description = "Shown while the app reads the diagrams in a new book"
                    setShowBadge(false)
                })
            }
            val open = PendingIntent.getActivity(
                ctx, 0,
                Intent(ctx, MainActivity::class.java).setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )
            val heading = if (percent >= 0) "Reading diagrams · $percent%" else "Reading diagrams"
            // on the lock screen: progress only, not which book is being read
            val public = Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_monochrome)
                .setContentTitle(heading)
                .setProgress(100, percent.coerceAtLeast(0), percent < 0)
                .build()
            return Notification.Builder(ctx, CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher_monochrome)
                .setContentTitle(heading)
                .setContentText(title)
                .setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(public)
                .setProgress(100, percent.coerceAtLeast(0), percent < 0)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(open)
                .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
                .build()
        }
    }
}
