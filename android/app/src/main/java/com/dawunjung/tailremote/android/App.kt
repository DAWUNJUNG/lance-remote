package com.dawunjung.tailremote.android

import android.app.Activity
import android.app.Application
import android.os.Build
import android.os.Bundle
import androidx.appcompat.app.AppCompatDelegate

class App : Application(), Application.ActivityLifecycleCallbacks {
    override fun onCreate() {
        super.onCreate()
        Settings.init(this)
        Tailscale.init(this)
        AppCompatDelegate.setDefaultNightMode(Settings.nightMode)
        registerActivityLifecycleCallbacks(this)
        UpdateJob.schedule(this)
    }

    override fun onActivityStarted(activity: Activity) { if (shown++ == 0) ScreensWidget.drawAll(this) }
    override fun onActivityStopped(activity: Activity) { shown-- }
    override fun onActivityCreated(activity: Activity, state: Bundle?) = Unit
    override fun onActivityResumed(activity: Activity) = Unit
    override fun onActivityPaused(activity: Activity) = Unit
    override fun onActivitySaveInstanceState(activity: Activity, state: Bundle) = Unit
    override fun onActivityDestroyed(activity: Activity) = Unit

    companion object {
        private var shown = 0

        /** On the screen, holding a connection, or with somebody using this phone from afar. */
        val inUse: Boolean get() = shown > 0 || KeepAliveService.running ||
            BuildConfig.PHONE_HOST && Build.VERSION.SDK_INT >= 33 && PhoneHost.instance?.viewerAddress != null
    }
}
