package com.dawunjung.tailremote.android

import android.content.Intent
import android.graphics.Color
import android.os.SystemClock
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assume.assumeNotNull
import org.junit.Test
import org.junit.runner.RunWith

/**
 * Not a test: opens the app with two computers that are not there, for someone who wants to try it by hand.
 * `adb shell am instrument -w -e minutes 60 -e class com.dawunjung.tailremote.android.FakeComputers com.dawunjung.tailremote.android.test/androidx.test.runner.AndroidJUnitRunner`
 * What they receive is in `adb logcat -s FakeHost`.
 */
@RunWith(AndroidJUnit4::class)
class FakeComputers {
    @Test fun stay() {
        val minutes = InstrumentationRegistry.getArguments().getString("minutes")
        assumeNotNull(minutes)
        val instrumentation = InstrumentationRegistry.getInstrumentation()
        Settings.init(instrumentation.targetContext)
        Settings.hosts = emptyList()
        FakeHost("사무실 PC", "windows", monitors = 2, sound = true).save()
        FakeHost("매장 Mac", "macos", color = Color.rgb(112, 58, 78)).save()
        instrumentation.targetContext.startActivity(Intent(instrumentation.targetContext, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        SystemClock.sleep(minutes!!.toLong() * 60_000)
    }
}
