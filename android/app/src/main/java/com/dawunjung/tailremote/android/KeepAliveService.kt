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

/**
 * Holds the process for three minutes after the app leaves the screen, so checking a message does not drop
 * the connection. Then the sessions are closed to spare the battery and the computer's session slots; they
 * reconnect on return.
 */
class KeepAliveService : Service() {
    private val handler = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_computer)
            .setContentTitle(getString(R.string.keep_alive_title))
            .setContentText(getString(R.string.keep_alive_body))
            .setContentIntent(open)
            .setOngoing(true)
            .build()
        val type = if (Build.VERSION.SDK_INT >= 34) ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE else 0
        ServiceCompat.startForeground(this, 1, notification, type)
        handler.removeCallbacksAndMessages(null)
        handler.postDelayed(::expire, LIMIT)
        return START_NOT_STICKY
    }

    // Android's own limit for this service type is about the same three minutes.
    override fun onTimeout(startId: Int) = expire()

    private fun expire() {
        onExpire?.invoke()
        stopSelf()
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }

    companion object {
        private const val CHANNEL = "keep-alive"
        private const val LIMIT = 170_000L

        /** Set by the activity that owns the sessions. */
        var onExpire: (() -> Unit)? = null

        fun start(context: Context) {
            context.getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.keep_alive_channel), NotificationManager.IMPORTANCE_LOW)
            )
            // Refused when the system already counts the app as being in the background: close right away.
            runCatching { context.startForegroundService(Intent(context, KeepAliveService::class.java)) }
                .onFailure { onExpire?.invoke() }
        }

        fun stop(context: Context) {
            context.stopService(Intent(context, KeepAliveService::class.java))
        }
    }
}
