package com.dawunjung.tailremote.android

import android.app.Activity
import android.content.ComponentName
import android.view.WindowManager

/**
 * Asks for the keys Android otherwise keeps (Meta combinations, Alt+Tab). Both ways are reached by name
 * because most phones have neither; adapted from TailDesk Mobile (AGPL-3.0). Samsung's DeX call covers Meta;
 * `setKeyboardCaptureEnabled` exists from Android 16 QPR2 and needs CAPTURE_KEYBOARD.
 */
class SystemKeys(private val activity: Activity) {
    private var on = false

    fun capture(wanted: Boolean) {
        if (wanted == on) return
        on = wanted
        runCatching {
            val type = Class.forName("com.samsung.android.view.SemWindowManager")
            type.getDeclaredMethod("requestMetaKeyEvent", ComponentName::class.java, Boolean::class.javaPrimitiveType)
                .invoke(type.getMethod("getInstance").invoke(null), activity.componentName, wanted)
        }
        runCatching {
            val attributes = activity.window.attributes
            WindowManager.LayoutParams::class.java
                .getMethod("setKeyboardCaptureEnabled", Boolean::class.javaPrimitiveType).invoke(attributes, wanted)
            activity.window.attributes = attributes
        }
    }
}
