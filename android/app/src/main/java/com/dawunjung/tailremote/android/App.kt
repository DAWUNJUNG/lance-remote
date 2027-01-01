package com.dawunjung.tailremote.android

import android.app.Application
import androidx.appcompat.app.AppCompatDelegate

class App : Application() {
    override fun onCreate() {
        super.onCreate()
        Settings.init(this)
        Tailscale.init(this)
        AppCompatDelegate.setDefaultNightMode(Settings.nightMode)
    }
}
