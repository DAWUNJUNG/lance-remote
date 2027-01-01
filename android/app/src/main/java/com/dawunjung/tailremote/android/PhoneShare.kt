package com.dawunjung.tailremote.android

import android.app.Activity
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.projection.MediaProjectionConfig
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Bundle
import android.os.IBinder
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/** Has no face of its own: it only brings up Android's question whether the screen may be shared. */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
class PhoneShare : ComponentActivity() {
    private val asked = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { answer ->
        val permission = answer.data
        if (answer.resultCode == Activity.RESULT_OK && permission != null && PhoneHost.instance != null) {
            runCatching { startForegroundService(Intent(this, PhoneCast::class.java).putExtra(PhoneCast.PERMISSION, permission)) }
        }
        finish()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) return
        val projections = getSystemService(MediaProjectionManager::class.java)
        // The whole screen, not one app: the remote person moves between them.
        asked.launch(if (Build.VERSION.SDK_INT >= 34) projections.createScreenCaptureIntent(MediaProjectionConfig.createConfigForDefaultDisplay()) else projections.createScreenCaptureIntent())
    }

    companion object {
        fun ask(context: Context) = context.startActivity(Intent(context, PhoneShare::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
    }
}

/** Android demands a foreground service for as long as the screen is shared. */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
class PhoneCast : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val texts = ContextCompat.getContextForLanguage(this)
        getSystemService(NotificationManager::class.java).createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.phone_sharing), NotificationManager.IMPORTANCE_LOW))
        startForeground(3, NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_computer).setContentTitle(texts.getString(R.string.phone_sharing)).setOngoing(true).build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION)
        val permission = intent?.getParcelableExtra(PERMISSION, Intent::class.java)
        val host = PhoneHost.instance
        val projection = permission?.let { runCatching { getSystemService(MediaProjectionManager::class.java).getMediaProjection(Activity.RESULT_OK, it) }.getOrNull() }
        if (host == null || projection == null) stopSelf() else host.share(projection)
        return START_NOT_STICKY
    }

    companion object {
        const val PERMISSION = "permission"
        private const val CHANNEL = "phone-sharing"
        fun stop(context: Context) { context.stopService(Intent(context, PhoneCast::class.java)) }
    }
}
