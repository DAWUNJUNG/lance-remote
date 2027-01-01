package com.dawunjung.tailremote.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Holds the process for three minutes after the app leaves the screen, so checking a message does not drop
 * the connection. Then the sessions are closed to spare the battery and the computer's session slots; they
 * reconnect on return. A computer that is sending or receiving a file keeps its session until that is done.
 */
class KeepAliveService : Service() {
    private val handler = Handler(Looper.getMainLooper())

    override fun onCreate() {
        super.onCreate()
        running = true
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        // Before Android 13 only activities know the language chosen in the app.
        val texts = ContextCompat.getContextForLanguage(this)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_computer)
            .setContentTitle(texts.getString(R.string.keep_alive_title))
            .setContentText(texts.getString(R.string.keep_alive_body))
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC else 0
        // Refused when the system already counts the app as being in the background: close right away.
        val shown = runCatching { ServiceCompat.startForeground(this, 1, notification, type) }.isSuccess
        handler.removeCallbacksAndMessages(null)
        if (shown) handler.postDelayed(::expire, LIMIT) else expire()
        return START_NOT_STICKY
    }

    // Android 15 allows six hours a day.
    override fun onTimeout(startId: Int, fgsType: Int) {
        onExpire?.invoke {}
        stopSelf()
    }

    private fun expire() {
        val close = onExpire ?: return stopSelf()
        handler.postDelayed(::expire, AGAIN)
        close { busy -> if (!busy) stopSelf() }
    }

    override fun onDestroy() {
        running = false
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "keep-alive"
        private const val LIMIT = 170_000L
        private const val AGAIN = 15_000L

        var running = false
            private set

        /** Set by the activity that owns the sessions. Closes the idle ones and tells whether any are left. */
        var onExpire: (((busy: Boolean) -> Unit) -> Unit)? = null

        fun start(context: Context) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.keep_alive_channel), NotificationManager.IMPORTANCE_LOW)
            )
            // Not startForegroundService: Android ends the whole app when that is stopped before it has run,
            // which happens to someone who comes straight back.
            runCatching { context.startService(Intent(context, KeepAliveService::class.java)) }.onFailure { onExpire?.invoke {} }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, KeepAliveService::class.java))
        }
    }
}
