package com.dawunjung.tailremote.android

import android.appwidget.AppWidgetHost
import android.appwidget.AppWidgetManager
import android.content.ComponentName
import android.content.Intent
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.Rect
import android.os.LocaleList
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.view.inspector.WindowInspector
import android.widget.RemoteViews
import android.widget.TextView
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.os.LocaleListCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.children
import androidx.core.view.isVisible
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleCallback
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import androidx.test.uiautomator.By
import androidx.test.uiautomator.UiDevice
import androidx.test.uiautomator.Until
import java.io.File
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TestRule
import org.junit.runner.RunWith
import org.junit.runners.model.Statement

@RunWith(AndroidJUnit4::class)
class SessionTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val shots = File(instrumentation.targetContext.getExternalFilesDir(null), "shots").apply { mkdirs() }
    private lateinit var office: FakeHost
    private lateinit var shop: FakeHost
    private lateinit var scenario: ActivityScenario<MainActivity>
    private lateinit var activity: MainActivity
    private val newest = ActivityLifecycleCallback { screen, stage -> if (screen is MainActivity && stage == Stage.CREATED) activity = screen }
    private lateinit var normal: Configuration

    /** A failure on a machine far away must explain itself. */
    @get:Rule val explain = TestRule { test, _ ->
        object : Statement() {
            override fun evaluate() = try {
                FakeHost.startDiary()
                test.evaluate()
            } catch (skipped: org.junit.AssumptionViolatedException) {
                throw skipped
            } catch (failure: Throwable) {
                throw AssertionError("${failure.message}\n--- what happened, in seconds\n${FakeHost.diary.joinToString("\n")}\n---", failure)
            }
        }
    }

    @Before fun start() {
        device.executeShellCommand("settings put secure show_ime_with_hard_keyboard 1")
        Settings.init(instrumentation.targetContext)
        Settings.hosts = emptyList()
        Settings.lastUpdateCheck = System.currentTimeMillis()
        Settings.keymap = "raw"
        Settings.keyRow = RowKeys.DEFAULT
        Settings.shortcuts = emptyList()
        Settings.layout = emptyList()
        Settings.padShown = false
        Settings.noticeOffers = 2
        Settings.padPlace = 0.5f to 0.8f
        Thumbnails(instrumentation.targetContext).clear()
        office = FakeHost("사무실 PC", "windows", monitors = 2).apply { save() }
        shop = FakeHost("매장 Mac", "macos", color = Color.rgb(112, 58, 78)).apply { save() }
        instrumentation.runOnMainSync { ActivityLifecycleMonitorRegistry.getInstance().addLifecycleCallback(newest) }
        scenario = ActivityScenario.launch(MainActivity::class.java)
        // The screens under test are the Korean ones, whatever the device speaks. Android loses a language that
        // is set while an app starts, so this waits for the screen.
        fun korean() = ui { it.resources.configuration.locales[0].language == "ko" }
        if (!korean()) {
            ui { AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags("ko")) }
            until("in Korean") { korean() }
        }
        normal = ui { Configuration(it.resources.configuration) }
    }

    @After fun stop() {
        try {
            // An app that closes while text size or density still change back can leave Android with a home
            // screen that is never told it is visible, and then nothing after it gets a touch or a key.
            until("the phone as it was") { ui { it.resources.configuration }.run { fontScale == normal.fontScale && densityDpi == normal.densityDpi && uiMode == normal.uiMode } }
            device.waitForIdle()
        } finally {
            close()
        }
    }

    private fun close() {
        scenario.close()
        instrumentation.runOnMainSync { ActivityLifecycleMonitorRegistry.getInstance().removeLifecycleCallback(newest) }
        office.close()
        shop.close()
        device.setOrientationNatural()
        device.unfreezeRotation()
    }

    /** Not ActivityScenario.onActivity: that waits for an idle moment first, which a screen that moves may not have for minutes. */
    private fun <T> ui(block: (MainActivity) -> T): T {
        var result: Result<T>? = null
        instrumentation.runOnMainSync { result = runCatching { block(activity) } }
        return result!!.getOrThrow()
    }

    private fun until(what: String, seconds: Int = 20, condition: () -> Boolean) = until({ what }, seconds, condition)

    /** [what] is put together at the end, so that it tells what had arrived by then. */
    private fun until(what: () -> String, seconds: Int = 20, condition: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + seconds * 1000
        while (!condition()) {
            if (SystemClock.elapsedRealtime() > end) {
                shot("failed")
                throw AssertionError("timed out waiting for: ${what()}")
            }
            SystemClock.sleep(100)
        }
    }

    private fun shot(name: String) {
        SystemClock.sleep(700)
        device.takeScreenshot(File(shots, "$name.png"))
    }

    private fun js(session: Session, script: String): String {
        val done = CountDownLatch(1)
        var value = ""
        ui { session.webView!!.evaluateJavascript(script) { value = it; done.countDown() } }
        assertTrue(done.await(30, TimeUnit.SECONDS))
        return value
    }

    /** As [press], in the page. */
    private fun tap(session: Session, id: String, tries: Int = 3) {
        SystemClock.sleep(500)
        // For a moment after the keyboard has gone, its button is out of sight and not yet in its place.
        var at = ""
        until("$id can be pressed") {
            at = js(session, """(e => {
                const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
                return e.getAnimations().length || !e.contains(document.elementFromPoint(x, y)) ? '' : [x * devicePixelRatio, y * devicePixelRatio].join();
            })(document.getElementById('$id'))""").trim('"')
            at.isNotEmpty()
        }
        val (x, y) = at.split(',').map { it.toFloat().toInt() }
        val corner = IntArray(2).also { ui { _ -> session.webView!!.getLocationOnScreen(it) } }
        // On a slow machine the finger is up too late: the page takes that for a long press, which clicks nothing.
        js(session, "window.pressed = ''; for (const type of ['click', 'contextmenu']) addEventListener(type, () => { window.pressed = type; }, { capture: true, once: true })")
        FakeHost.note("tap $id at ${corner[0] + x},${corner[1] + y} taken: ${device.click(corner[0] + x, corner[1] + y)}")
        val end = SystemClock.elapsedRealtime() + 3_000
        var pressed: String
        do { SystemClock.sleep(100); pressed = js(session, "window.pressed").trim('"') } while (pressed.isEmpty() && SystemClock.elapsedRealtime() < end)
        if (pressed == "contextmenu" && tries > 1) tap(session, id, tries - 1)
    }

    /** The picture is playing, whichever viewer runs. */
    private fun playing(session: Session) = ui { session.webView != null } &&
        js(session, "[...document.querySelectorAll('video')].some(v => v.videoWidth > 0 && v.currentTime > 0)") == "true"

    /** Coming back counts only for an app that was told it left, which takes seconds on a slow machine. */
    private fun goHome() {
        device.pressHome()
        until("in the background") { ui { !it.lifecycle.currentState.isAtLeast(androidx.lifecycle.Lifecycle.State.STARTED) } }
    }

    private fun comeBack() = device.executeShellCommand("am start -n ${instrumentation.targetContext.packageName}/${MainActivity::class.java.name}")

    private fun open(host: FakeHost, display: String? = "1"): Session {
        val saved = Settings.hosts.first { it.address == host.address }
        val session = ui { it.open(saved, display); it.current!! }
        until("${saved.name} picture", 40) { playing(session) }
        js(session, TRACE)
        return session
    }

    private fun hardware(action: Int, keyCode: Int, scanCode: Int, meta: Int = 0) = ui {
        val now = SystemClock.uptimeMillis()
        it.dispatchKeyEvent(KeyEvent(now, now, action, keyCode, 0, meta, 7, scanCode, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD))
    }

    /** A person's tap: the first moment after something appears or goes away belongs to the tap before it. */
    private fun press(selector: androidx.test.uiautomator.BySelector) {
        if (!device.wait(Until.hasObject(selector), 8_000)) { shot("failed"); throw AssertionError("not on screen: $selector") }
        SystemClock.sleep(500)
        // A list that was drawn again in the meantime has a new one.
        device.wait(Until.findObject(selector), 8_000).click()
    }

    private val keyboardShown get() = ui { ViewCompat.getRootWindowInsets(it.window.decorView)!!.isVisible(WindowInsetsCompat.Type.ime()) }

    private fun openKeyboard(session: Session) {
        tap(session, "dockKeyboard")
        until("keyboard") { keyboardShown }
        until("key row") { ui { it.findViewById<android.view.View>(R.id.keyRow).isShown } }
        SystemClock.sleep(600)
    }

    @Test fun listShowsWhatEachComputerAnswers() {
        until("both computers answered") { device.hasObject(By.text("2번 모니터")) }
        shot("list")
        try {
            device.executeShellCommand("cmd uimode night yes")
            until("dark") { ui { it.resources.configuration.isNightModeActive } }
            until("list again") { device.hasObject(By.text("2번 모니터")) }
            shot("list-dark")
            ui { assertEquals("fills the window after a theme change", it.window.decorView.height, it.findViewById<android.view.View>(R.id.root).height) }
        } finally {
            device.executeShellCommand("cmd uimode night no")
        }
    }

    @Test fun twoSessionsSplitAndSurviveRotation() {
        val first = open(office)
        shot("session")
        val second = open(shop)
        assertEquals(2, ui { it.sessions.size })
        ui { it.split(2) }
        until("both panes") { ui { first.view.isShown && second.view.isShown } }
        shot("split-portrait")
        ui {
            assertEquals(first.view.width, second.view.width)
            assertTrue(first.view.top != second.view.top)
            it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_LANDSCAPE
        }
        until("side by side") { ui { first.view.left != second.view.left && first.view.top == second.view.top } }
        shot("split-landscape")
        ui { assertFalse("white status icons on the dark bar", WindowCompat.getInsetsController(it.window, it.window.decorView).isAppearanceLightStatusBars) }
        assertTrue(playing(first) && playing(second))
        // One offer each: neither rotation nor splitting connected again.
        office.expectNoNeedlessOffer()
        shop.expectNoNeedlessOffer()

        ui { it.split(1); it.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT }
        until("one pane") { ui { !first.view.isShown || !second.view.isShown } }
        ui { it.onBackPressedDispatcher.onBackPressed() }
        ui { assertEquals("Back keeps the screens open", 2, it.sessions.size) }
        shot("list-with-sessions")
        ui { it.close(first) }
        ui { assertEquals(listOf(second), it.sessions) }
        assertTrue("closing ends the connection", ui { first.parked })
    }

    @Test fun allMonitorsFourPanesKeyRowAndFullScreen() {
        try {
            device.executeShellCommand("settings put secure immersive_mode_confirmations confirmed")
            device.executeShellCommand("wm density 240")
            until("large screen") { ui { it.resources.configuration.smallestScreenWidthDp >= 600 } }
            until("both computers answered") { device.hasObject(By.text("2번 모니터")) }
            press(By.text("모두 보기"))
            until("both monitors") { office.offers.sorted() == listOf("1", "2") }
            ui { it.split(4) }
            open(shop)
            until("three pictures") { ui { it.sessions.toList() }.all(::playing) }
            tap(ui { it.current!! }, "keysButton")
            until("key row") { ui { it.findViewById<View>(R.id.keyRow).isShown } }
            shot("four-panes")
            device.findObject(By.desc("전체 화면")).click()
            until("bars gone") { ui { !ViewCompat.getRootWindowInsets(it.window.decorView)!!.isVisible(WindowInsetsCompat.Type.statusBars()) } }
            shot("full-screen")
            device.pressBack()
            until("bars back") { ui { it.findViewById<android.view.View>(R.id.sessionBar).isVisible } }
            assertEquals(3, ui { it.sessions.size })
        } finally {
            device.executeShellCommand("wm density reset")
        }
    }

    @Test fun screensGoWhereTheyAreDraggedAndAWidgetKeepsThat() {
        val context = instrumentation.targetContext
        val app = context.packageName
        fun session(display: String) = ui { it.sessions.first { session -> session.displayId == display } }
        fun box(session: Session) = ui { Rect().also { box -> IntArray(2).let { at -> session.view.getLocationOnScreen(at); box.set(at[0], at[1], at[0] + session.view.width, at[1] + session.view.height) } } }
        until("the computer answered") { device.hasObject(By.text("2번 모니터")) }
        shot("monitors")
        press(By.text("모두 보기"))
        until("two pictures", 40) { ui { it.sessions.size } == 2 && ui { it.sessions.toList() }.all(::playing) }
        val (main, left) = session("1") to session("2")
        press(By.textContains("사무실 PC · 2"))
        shot("monitors-placed")
        assertTrue("as on the desk", box(left).right <= box(main).left)
        assertEquals("a quarter", box(main).width(), box(left).width() * 3, 12)

        // The line between them, to the middle.
        val line = box(left).right + 6
        device.swipe(line, box(left).centerY(), box(left).left + (box(main).right - box(left).left) / 2, box(left).centerY(), 30)
        until("the same width") { kotlin.math.abs(box(main).width() - box(left).width()) < 40 }

        // By its tab onto the upper side of the other.
        fun drag(tab: Int, x: Int, y: Int) {
            val from = ui { IntArray(2).also { at -> (it.findViewById<android.view.ViewGroup>(R.id.tabs).getChildAt(tab)).run { getLocationOnScreen(at); at[0] += height; at[1] += height / 2 } } }
            device.drag(from[0], from[1], x, y, 60)
        }
        val first = ui { it.sessions.indexOf(main) }
        drag(first, box(left).centerX(), box(left).top + box(left).height() / 8)
        until("one above the other") { box(main).bottom <= box(left).top && box(main).left == box(left).left }
        shot("dragged-above")
        drag(first, box(left).centerX(), box(left).centerY())
        until("changed places") { box(left).bottom <= box(main).top }
        assertTrue(playing(main) && playing(left))
        assertEquals("nobody connected again", listOf("1", "2"), office.offers.sorted())

        press(By.desc("더 보기"))
        press(By.text("화면 나눠 보기"))
        shot("split-sheet")
        press(By.text("지금 배치를 위젯으로 만들기"))
        assertTrue(device.wait(Until.hasObject(By.text("홈 화면에 추가")), 8_000))
        shot("widget-arranged")
        device.pressBack()

        device.executeShellCommand("appwidget grantbind --package $app --user 0")
        val home = AppWidgetHost(context, 7)
        val id = home.allocateAppWidgetId()
        try {
            assertTrue(AppWidgetManager.getInstance(context).bindAppWidgetIdIfAllowed(id, ComponentName(context, ScreensWidget::class.java)))
            ui { activity -> activity.sessions.toList().forEach(activity::close) }
            ScreensWidget.set(context, id, listOf("책상", "${office.address.origin}\n1", "${office.address.origin}\n2", "=\nc700 1 0"))
            device.executeShellCommand("am start -n $app/${MainActivity::class.java.name} -a ${ScreensWidget.OPEN} --ei ${AppWidgetManager.EXTRA_APPWIDGET_ID} $id")
            until("both again", 40) { ui { it.sessions.size } == 2 && ui { it.sessions.toList() }.all(::playing) }
            shot("widget-opened-arranged")
            assertTrue(box(session("2")).bottom <= box(session("1")).top)
            assertEquals("seventy percent", box(session("1")).height() * 7, box(session("2")).height() * 3, 40)
        } finally {
            home.deleteHost()
            device.executeShellCommand("appwidget revokebind --package $app --user 0")
        }
    }

    @Test fun hardwareKeysReachTheActiveComputerOnly() {
        open(shop)
        val session = open(office)
        until("viewer takes keys") { ui { session.takesKeys } }
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_META_LEFT, 125, KeyEvent.META_META_ON)
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_E, 18, KeyEvent.META_META_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_E, 18, KeyEvent.META_META_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_META_LEFT, 125)
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_KANA, 122)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_KANA, 122)
        until({ "keys at the computer: ${office.keys}" }) { office.keys.size >= 6 }
        assertEquals(listOf("+MetaLeft", "+KeyE", "-KeyE", "-MetaLeft", "+Lang1", "-Lang1"), office.keys)
        assertEquals(emptyList<String>(), shop.keys)

        // The way to the bars and back: the app's, then the viewer's own.
        office.keys.clear()
        val held = KeyEvent.META_CTRL_ON or KeyEvent.META_ALT_ON or KeyEvent.META_SHIFT_ON
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_M, 50, held)
        until("app's bar") { ui { it.findViewById<View>(R.id.listButton).isFocused } }
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_DPAD_RIGHT, 106)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_DPAD_RIGHT, 106)
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_M, 50, held)
        until("viewer's bar") { js(session, "!!document.activeElement.closest('#toolbar, #touchBar')") == "true" && ui { !session.takesKeys } }
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_ESCAPE, 1)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_ESCAPE, 1)
        until("back") { ui { session.takesKeys } }
        assertEquals("the bars' keys are not the computer's", emptyList<String>(), office.keys)

        office.keys.clear()
        ui { it.findViewById<KeyRow>(R.id.keyRow).press("ControlLeft+ShiftLeft+F5") }
        until("key row") { office.keys.size >= 6 }
        assertEquals(listOf("+ControlLeft", "+ShiftLeft", "+F5", "-F5", "-ShiftLeft", "-ControlLeft"), office.keys)
        ui { it.findViewById<KeyRow>(R.id.keyRow).press("ControlLeft+AltLeft+Delete") }
        until("Ctrl+Alt+Del") { "sas" in office.messages }

        // The row is labelled like the computer's keyboard: on a Mac its ⌘ is ⌘, whatever the key mode.
        // Real keys follow the mode: Ctrl+C of a PC keyboard copies on the Mac.
        val mac = ui { activity -> activity.open(Settings.hosts.first { it.address == shop.address }, "1"); activity.current!! }
        ui { Settings.keymap = "smart"; mac.applySettings() }
        until("viewer takes keys") { ui { mac.takesKeys } }
        ui { it.findViewById<KeyRow>(R.id.keyRow).press("MetaLeft+ArrowLeft") }
        until({ "row on the Mac: ${shop.keys}" }) { shop.keys.size >= 4 }
        assertEquals(listOf("+MetaLeft", "+ArrowLeft", "-ArrowLeft", "-MetaLeft"), shop.keys)
        shop.keys.clear()
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_CTRL_LEFT, 29, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_CTRL_LEFT, 29)
        until({ "Ctrl+C on the Mac: ${shop.keys}" }) { shop.keys.size >= 4 }
        assertEquals(listOf("+MetaLeft", "+KeyC", "-KeyC", "-MetaLeft"), shop.keys)
        shop.keys.clear()
        ui { activity -> activity.open(Settings.hosts.first { it.address == office.address }, "1") }

        // A tile that loses the focus lets go of what is held.
        office.keys.clear()
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_SHIFT_LEFT, 42, KeyEvent.META_SHIFT_ON)
        ui { activity -> activity.open(Settings.hosts.first { it.address == shop.address }, "1") }
        until("release") { "-ShiftLeft" in office.keys }
    }

    /** Orca's benchmark: the row sits on the phone's keyboard, never closes it, and knows holds, locks and repeats. */
    @Test fun keyRowAboveTheKeyboard() {
        val session = open(office)
        assertEquals("the page's button for special keys is named in the app's language", "\"특수 키\"", js(session, "document.getElementById('keysButton').getAttribute('aria-label')"))
        openKeyboard(session)
        shot("key-row")
        val row = ui { it.findViewById<KeyRow>(R.id.keyRow) }
        ui {
            val corner = IntArray(2)
            fun top(view: android.view.View) = view.getLocationOnScreen(corner).let { corner[1] }
            val keyboard = ViewCompat.getRootWindowInsets(it.window.decorView)!!.getInsets(WindowInsetsCompat.Type.ime()).bottom
            assertEquals("the page ends above the row", top(row), top(session.webView!!) + session.webView!!.height)
            assertEquals("the row ends above the keyboard", it.window.decorView.height - keyboard, top(row) + row.height)
        }
        assertEquals("the page draws no second row", "true", js(session, "document.getElementById('keyBar').hidden || !document.getElementById('keyBar').getClientRects().length"))

        fun expect(vararg keys: String) {
            until({ "${keys.toList()}: ${office.keys}" }) { office.keys.size >= keys.size }
            assertEquals(keys.toList(), office.keys)
            office.keys.clear()
            assertTrue("the keyboard stays", keyboardShown)
        }
        device.findObject(By.text("Esc")).click()
        expect("+Escape", "-Escape")
        // Hold a key: the same place offers it with each modifier, named as on a PC.
        device.findObject(By.text("Tab")).click(3_000) // on a slow machine 700 ms counted as a tap
        assertEquals("the finger that held it presses nothing", emptyList<String>(), office.keys)
        shot("key-row-hold")
        assertTrue(device.wait(Until.hasObject(By.text("Win+Tab")), 8_000))
        assertFalse(device.hasObject(By.textContains("⌘")))
        device.findObject(By.text("Alt+Tab")).click()
        expect("+AltLeft", "+Tab", "-Tab", "-AltLeft")
        // One tap: the next key only. Two: until tapped again.
        device.findObject(By.text("Ctrl")).click()
        until("page holds Ctrl") { office.keys.toList() == listOf("+ControlLeft") }
        device.findObject(By.text("Tab")).click()
        expect("+ControlLeft", "+Tab", "-ControlLeft", "-Tab")
        ui { fun ctrl(at: android.view.View): android.view.View? = if (at is android.widget.TextView && at.text == "Ctrl") at else (at as? android.view.ViewGroup)?.let { g -> (0 until g.childCount).firstNotNullOfOrNull { i -> ctrl(g.getChildAt(i)) } }
            ctrl(row)!!.run { performClick(); performClick() } }
        repeat(2) { device.findObject(By.text("Tab")).click(); SystemClock.sleep(300) }
        expect("+ControlLeft", "+Tab", "-Tab", "+Tab", "-Tab")
        shot("key-row-locked")
        device.findObject(By.text("Ctrl")).click()
        expect("-ControlLeft")
        // Arrows repeat while held. The finger waits for the fifth: a slow machine manages fewer in any fixed time.
        val left = device.findObject(By.text("←")).visibleCenter
        val down = SystemClock.uptimeMillis()
        fun finger(action: Int) = instrumentation.sendPointerSync(MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, left.x.toFloat(), left.y.toFloat(), 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN })
        finger(MotionEvent.ACTION_DOWN)
        try {
            until({ "repeats: ${office.keys.size}" }) { office.keys.count { it == "+ArrowLeft" } >= 5 }
        } finally { finger(MotionEvent.ACTION_UP) }
        SystemClock.sleep(300)
        val count = office.keys.size
        SystemClock.sleep(500)
        assertEquals("stops with the finger", count, office.keys.size)

        // The sheet with the other keys leaves the keyboard and the page's focus alone.
        press(By.desc("키 더 보기"))
        device.wait(Until.hasObject(By.text("F5")), 5_000)
        shot("more-keys")
        office.keys.clear()
        press(By.text("F5"))
        expect("+F5", "-F5")
        device.pressBack()
        until("sheet gone") { !device.hasObject(By.text("F5")) }
        assertTrue(keyboardShown)
        device.findObject(By.desc("키보드 내리기")).click()
        until("keyboard gone") { !keyboardShown && ui { !row.isShown } }
        assertTrue(ui { session.takesKeys })
    }

    /** Out of sight a modifier would turn every click into a shortcut. */
    @Test fun modifiersDoNotOutliveTheirRow() {
        val session = open(office)
        openKeyboard(session)
        val row = ui { it.findViewById<KeyRow>(R.id.keyRow) }
        fun ctrl(at: View = row): View? = if ((at as? TextView)?.text == "Ctrl") at else (at as? ViewGroup)?.children?.firstNotNullOfOrNull(::ctrl)
        fun tap(times: Int) = ui { repeat(times) { ctrl()!!.performClick() } }
        fun expect(vararg keys: String) {
            until({ "${keys.toList()}: ${office.keys}" }) { office.keys.toList() == keys.toList() }
            office.keys.clear()
        }
        tap(1)
        expect("+ControlLeft")
        val stage = IntArray(2).also { ui { _ -> session.webView!!.getLocationOnScreen(it) } }
        device.click(stage[0] + 300, stage[1] + 300)
        until({ "clicked: ${office.clicks}" }) { office.clicks.size == 2 }
        expect("-ControlLeft")
        // Sooner than the row shows it, the second press would count as the second of two quick ones.
        until("shown as off") { ui { !ctrl()!!.isSelected } }
        tap(1)
        press(By.desc("키보드 내리기"))
        expect("+ControlLeft", "-ControlLeft")
        until("row gone") { ui { !row.isShown } }

        openKeyboard(session)
        tap(2)
        press(By.desc("키보드 내리기"))
        until("keyboard gone") { !keyboardShown }
        SystemClock.sleep(1_000)
        expect("+ControlLeft")
        assertTrue("what stays on stays in sight", ui { row.isShown })
        shot("locked-without-keyboard")
        press(By.text("Ctrl"))
        expect("-ControlLeft")
        until("row gone") { ui { !row.isShown } }
    }

    /** The keyboard closes when the person closes it, and never by itself. */
    @Test fun oneHandUprightAndSideways() {
        val session = open(office)
        shot("one-hand")
        tap(session, "keysButton")
        until("key row") { ui { it.findViewById<View>(R.id.keyRow).isShown } }
        ui { activity -> activity.findViewById<View>(R.id.keyRow).let { assertEquals("a finger high", activity.window.decorView.dp(48), it.height) } }
        tap(session, "keysButton")
        until("no key row") { ui { !it.findViewById<View>(R.id.keyRow).isShown } }
        openKeyboard(session)
        assertEquals("mouse buttons while typing", "\"false,false\"", js(session, "['mouseDock', 'mouseButton'].map(id => document.getElementById(id).classList.contains('dock-hidden')).join()"))
        shot("one-hand-typing")
        press(By.desc("키 더 보기"))
        press(By.text("작업 관리자"))
        until({ "task manager: ${office.keys}" }) { office.keys.size >= 6 }
        assertEquals(listOf("+ControlLeft", "+ShiftLeft", "+Escape", "-Escape", "-ShiftLeft", "-ControlLeft"), office.keys)
        shot("one-hand-keys")
        device.pressBack()
        SystemClock.sleep(500)
        ui { WindowCompat.getInsetsController(it.window, it.window.decorView).hide(WindowInsetsCompat.Type.ime()) }
        until("keyboard gone") { !keyboardShown }
        if (android.os.Build.VERSION.SDK_INT >= 29) {
            val (left, middle) = ui { activity ->
                val panes = activity.findViewById<View>(R.id.panes)
                val own = panes.systemGestureExclusionRects.single()
                assertEquals("as much of the edge as Android lets an app keep", activity.window.decorView.dp(200).toFloat(), own.height().toFloat(), 1f)
                val at = IntArray(2).also(panes::getLocationOnScreen)
                at[0] to at[1] + own.centerY()
            }
            device.swipe(left + 2, middle, left + 600, middle, 12)
            SystemClock.sleep(1_500)
            assertTrue("a swipe from the edge moves the pointer", ui { it.findViewById<View>(R.id.sessionScreen).isVisible })
        }
        try {
            device.setOrientationLeft()
            until("sideways") { ui { it.resources.configuration.screenHeightDp < 480 } }
            until("the page knows") { js(session, "document.getElementById('dockKeyboard').getAttribute('aria-pressed')") == "\"false\"" }
            SystemClock.sleep(600)
            fun picture() = js(session, "document.querySelector('video').getBoundingClientRect().width").toDouble().toInt()
            val whole = picture()
            js(session, "window.__sizes = [innerHeight]; addEventListener('resize', () => __sizes.push(innerHeight))")
            openKeyboard(session)
            until("bars gone") { ui { !it.findViewById<View>(R.id.sessionBar).isVisible } }
            until({ "as large as before: ${picture()} of $whole" }) { kotlin.math.abs(picture() - whole) < 4 }
            shot("sideways-typing")
            ui { WindowCompat.getInsetsController(it.window, it.window.decorView).hide(WindowInsetsCompat.Type.ime()) }
            until("bars back") { ui { it.findViewById<View>(R.id.sessionBar).isVisible } }
            until({ "the whole picture: ${picture()} of $whole, " + js(session, "[innerHeight, visualViewport.height, document.getElementById('keyBar').hidden, document.getElementById('dockKeyboard').className, document.getElementById('viewer').className, __sizes.join()].join(' ')") }) { js(session, "document.getElementById('dockKeyboard').classList.contains('dock-hidden')") == "false" && kotlin.math.abs(picture() - whole) < 4 }
            shot("sideways")
        } finally {
            device.setOrientationNatural()
        }
    }

    @Test fun theListFollowsTheThemeWhileAScreenIsOpen() {
        val session = open(office)
        try {
            device.executeShellCommand("cmd uimode night yes")
            until("dark") { ui { it.resources.configuration.isNightModeActive } }
            ui { it.onBackPressedDispatcher.onBackPressed() }
            assertTrue(device.wait(Until.hasObject(By.textContains("열어 둔 화면이 1개")), 8_000))
            shot("list-dark-open")
            ui { activity ->
                val title = activity.findViewById<ViewGroup>(R.id.toolbar).children.filterIsInstance<TextView>().first()
                assertTrue("title", androidx.core.graphics.ColorUtils.calculateContrast(title.currentTextColor, activity.getColor(R.color.surface)) > 7)
                assertEquals("background", activity.getColor(R.color.surface), (activity.window.decorView.background as android.graphics.drawable.ColorDrawable).color)
            }
            press(By.desc("설정"))
            assertTrue("settings", device.wait(Until.hasObject(By.text("화면 테마")), 8_000))
            device.pressBack()
            assertEquals("still the same connection", 1, office.offers.size)
            assertTrue(ui { !session.parked })
        } finally {
            device.executeShellCommand("cmd uimode night no")
        }
    }

    @Test fun theTickOfTheKeyboardSavesAName() {
        press(By.desc("더 보기"))
        press(By.text("이름 바꾸기"))
        val field = device.wait(Until.findObject(By.clazz("android.widget.EditText")), 8_000)
        field.text = "계산대"
        device.pressEnter()
        assertTrue(device.wait(Until.hasObject(By.text("계산대")), 8_000))
    }

    @Test fun theNoticeIsOfferedToWhoeverComesBack() {
        assumeTrue(android.os.Build.VERSION.SDK_INT >= 33 && ui { it.checkSelfPermission("android.permission.POST_NOTIFICATIONS") } != 0)
        Settings.noticeOffers = 0
        open(office)
        assertFalse(device.hasObject(By.text("알림 켜기")))
        goHome()
        comeBack()
        assertTrue(device.wait(Until.hasObject(By.text("알림 켜기")), 8_000))
        shot("notice")
        val dock = js(ui { it.current!! }, "document.getElementById('mouseDock').getBoundingClientRect().top * devicePixelRatio").toDouble()
        val page = IntArray(2).also { ui { activity -> activity.current!!.webView!!.getLocationOnScreen(it) } }
        assertTrue("above the mouse", device.findObject(By.text("알림 켜기")).visibleBounds.bottom <= page[1] + dock)
        device.findObject(By.text("알림 켜기")).click()
        assertTrue("Android asks", device.wait(Until.hasObject(By.pkg("com.google.android.permissioncontroller")), 8_000) || device.hasObject(By.pkg("com.android.permissioncontroller")))
        device.pressBack()
    }

    @Test fun typingGoesOnThroughADropAndAReload() {
        val session = open(office)
        openKeyboard(session)
        fun type(word: String) = ui { session.webView!!.onCreateInputConnection(EditorInfo())!!.commitText(word, 1) }
        val gone = CopyOnWriteArrayList<Long>()
        type("one ")
        until({ "one: ${office.texts}" }) { office.texts.joinToString("") == "one " }
        val done = java.util.concurrent.atomic.AtomicBoolean()
        val watching = Thread { while (!done.get()) { if (!keyboardShown) gone += SystemClock.uptimeMillis(); Thread.sleep(50) } }.apply { start() }
        office.drop()
        until("noticed") { ui { session.state?.phase == Phase.CONNECTING } }
        type("two ")
        until("connected again", 30) { office.offers.size >= 2 && ui { session.state?.phase == Phase.CONNECTED } }
        until({ "two: ${office.texts}" }) { office.texts.joinToString("") == "one two " }
        SystemClock.sleep(1_500)
        done.set(true)
        watching.join()
        assertEquals("the keyboard was gone", emptyList<Long>(), gone.toList())

        js(session, "window.old = true; location.reload()") // the old page still answers for a while
        until("picture again", 40) { js(session, "window.old") == "null" && playing(session) }
        until("keyboard again") { keyboardShown && js(session, "document.activeElement.id + document.activeElement.inputMode") == "\"softKeyboardtext\"" }
        SystemClock.sleep(600) // as in openKeyboard
        type("three")
        until({ "three: ${office.texts}" }) { office.texts.joinToString("") == "one two three" }
        assertEquals("nothing was clicked", emptyList<String>(), office.clicks.toList())
        shot("typing-after-reload")
    }

    @Test fun ownShortcutsOrderAndArrowPad() {
        val session = open(shop)
        tap(session, "keysButton")
        press(By.desc("키 더 보기"))
        press(By.text("단축키 만들기"))
        press(By.text("Shift"))
        press(By.text("⌘"))
        device.findObject(By.clazz("android.widget.EditText")).text = "ㄴ"
        shot("make-shortcut")
        press(By.text("⌘⇧S 추가하기"))
        until({ "in the row: ${Settings.keyRow}" }) { Settings.keyRow == RowKeys.DEFAULT + "Primary+ShiftLeft+KeyS" }
        ui { it.findViewById<KeyRow>(R.id.keyRow).press("Primary+ShiftLeft+KeyS") }
        until({ "shortcut: ${shop.keys}" }) { shop.keys.size >= 6 }
        assertEquals(listOf("+MetaLeft", "+ShiftLeft", "+KeyS", "-KeyS", "-ShiftLeft", "-MetaLeft"), shop.keys)

        press(By.desc("키 더 보기"))
        press(By.text("키 순서 바꾸기"))
        device.wait(Until.hasObject(By.text("Tab")), 5_000)
        SystemClock.sleep(600)
        shot("arrange-keys")
        // Drag Esc below Tab by its handle.
        val esc = device.findObjects(By.text("Esc")).last().visibleCenter
        val tab = device.findObjects(By.text("Tab")).last().visibleCenter
        device.swipe(device.displayWidth - 90, esc.y, device.displayWidth - 90, tab.y + 20, 40)
        until({ "moved: ${Settings.keyRow}" }) { Settings.keyRow.take(2) == listOf("Tab", "Escape") }
        device.pressBack()
        SystemClock.sleep(600)

        press(By.desc("키 더 보기"))
        press(By.text("방향 패드 켜기"))
        until("pad") { ui { it.findViewById<android.view.View>(R.id.keyPad).isShown } }
        shop.keys.clear()
        SystemClock.sleep(500)
        shot("arrow-pad")
        val pad = ui { it.findViewById<KeyPad>(R.id.keyPad) }
        val before = ui { pad.x to pad.y }
        val at = IntArray(2).also { ui { _ -> pad.getLocationOnScreen(it) } }
        device.swipe(at[0] + ui { pad.width } / 2, at[1] + 30, 40, at[1] - 300, 30)
        until("pad moved") { ui { pad.x < before.first && pad.y < before.second } }
        ui { assertTrue("stays inside", pad.x >= 0 && pad.y >= 0) }
        assertEquals(emptyList<String>(), shop.keys)
        assertTrue(playing(session))
    }

    /** A short drop heals behind the last picture; a real one is said at once. */
    @Test fun aShortDropStaysCalm() {
        val session = open(office)
        val seen = CopyOnWriteArrayList<String>()
        fun status() = ui { it.findViewById<android.view.ViewGroup>(R.id.tabs).getChildAt(0).contentDescription.toString() }
        assertTrue(status().endsWith("연결됨"))
        val done = java.util.concurrent.atomic.AtomicBoolean()
        val watching = Thread { while (!done.get()) { seen += status(); Thread.sleep(50) } }.apply { start() }
        office.drop()
        ui { session.nudge("network") }
        until("connected again", 30) { office.offers.size >= 2 && ui { session.state?.phase == Phase.CONNECTED } }
        done.set(true)
        watching.join()
        assertEquals("nothing but connected was shown", setOf("사무실 PC · 1, 연결됨"), seen.toSet())
        until("picture") { playing(session) }
        assertTrue(ConnectionLog.all().any { it.what == R.string.log_dropped })

        office.drop(refuse = true)
        until("told after a while", 40) { !status().endsWith("연결됨") }
        shot("dropped")
        office.refusing = false
        until("back", 60) { status().endsWith("연결됨") }
    }

    @Test fun twoFingersZoomThePicture() {
        val session = open(office)
        fun rect(side: String) = js(session, "document.querySelector('video').getBoundingClientRect().$side").toDouble()
        val whole = rect("width")
        val density = instrumentation.targetContext.resources.displayMetrics.density
        assertTrue("the picture is at the top, the mouse pad below it", rect("top") + rect("height") < ui { session.webView!!.height } / density / 2)
        val at = IntArray(2)
        ui { session.webView!!.getLocationOnScreen(at) }
        val x = at[0] + ((rect("left") + rect("width") / 2) * density).toFloat()
        val y = at[1] + ((rect("top") + rect("height") / 2) * density).toFloat()
        val fingers = Array(2) { MotionEvent.PointerProperties().apply { id = it; toolType = MotionEvent.TOOL_TYPE_FINGER } }
        val start = SystemClock.uptimeMillis()
        fun send(action: Int, apart: Float, count: Int = 2) {
            val places = Array(2) { MotionEvent.PointerCoords().apply { this.x = x + (if (it == 0) -apart else apart); this.y = y; pressure = 1f; size = 1f } }
            instrumentation.sendPointerSync(MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, count, fingers, places, 0, 0, 1f, 1f, 0, 0, InputDevice.SOURCE_TOUCHSCREEN, 0))
        }
        val second = 1 shl MotionEvent.ACTION_POINTER_INDEX_SHIFT
        send(MotionEvent.ACTION_DOWN, 60f, 1)
        send(MotionEvent.ACTION_POINTER_DOWN or second, 60f)
        for (apart in 70..300 step 10) send(MotionEvent.ACTION_MOVE, apart.toFloat())
        send(MotionEvent.ACTION_POINTER_UP or second, 300f)
        send(MotionEvent.ACTION_UP, 300f, 1)
        until("larger") { rect("width") > whole * 1.5 }
        shot("zoomed")
        assertEquals("nothing was clicked", emptyList<String>(), office.clicks)
    }

    @Test fun networkChangesAreHeardOnce() {
        val session = open(office)
        js(session, "window.__nudges = []; const n = trViewer.nudge; trViewer.nudge = (why) => { __nudges.push(why); n(why); }")
        SystemClock.sleep(2_000)
        assertEquals("[]", js(session, "__nudges"))
        try {
            device.executeShellCommand("svc wifi disable")
            // Without a mobile network this is just offline, which is nothing to connect with.
            val connectivity = instrumentation.targetContext.getSystemService(android.net.ConnectivityManager::class.java)
            @Suppress("DEPRECATION")
            until("Wi-Fi gone") { connectivity.allNetworks.none { connectivity.getNetworkCapabilities(it)?.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) == true } }
            SystemClock.sleep(1_000)
            js(session, "__nudges.length = 0")
            val mobileGone = CountDownLatch(1)
            var mobile = false
            connectivity.registerNetworkCallback(android.net.NetworkRequest.Builder().addTransportType(android.net.NetworkCapabilities.TRANSPORT_CELLULAR).build(), object : android.net.ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: android.net.Network) { mobile = true }
                override fun onLost(network: android.net.Network) = mobileGone.countDown()
            })
            device.executeShellCommand("svc wifi enable")
            until("heard", 40) { js(session, "__nudges.length") != "0" }
            // On a slow machine the last of it, a new address, came six seconds after the first.
            until("no more of it", 60) { val before = js(session, "__nudges.length"); SystemClock.sleep(8_000); js(session, "__nudges.length") == before }
            assertTrue("few: ${js(session, "__nudges")}", js(session, "__nudges.length").toInt() <= 3)
            until("picture", 40) { playing(session) }
            js(session, "__nudges.length = 0")
            // Android lets go of the mobile network half a minute later.
            FakeHost.note("mobile seen: $mobile, gone: ${mobile && mobileGone.await(60, TimeUnit.SECONDS)}")
            SystemClock.sleep(1_000)
            assertEquals("the end of the mobile network is no change", "[]", js(session, "__nudges"))
        } finally {
            device.executeShellCommand("svc wifi enable")
        }
        js(session, "__nudges.length = 0")
        until("settled") { playing(session) }
        val connections = office.offers.size
        goHome()
        comeBack()
        until("resume") { "resume" in js(session, "__nudges") }
        SystemClock.sleep(2_000)
        office.expectNoNeedlessOffer(since = connections)
    }

    @Test fun firstRunScanConfirmConnected() {
        ui { Settings.hosts = emptyList(); it.recreate() }
        assertTrue(device.wait(Until.hasObject(By.text("첫 컴퓨터를 연결해 볼까요?")), 8_000))
        shot("welcome")
        // What the camera would hand over.
        lateinit var list: ComputerList
        ui { list = MainActivity::class.java.getDeclaredField("computers").apply { isAccessible = true }.get(it) as ComputerList; list.showAdd("https://203.0.113.7:7443") }
        assertTrue(device.wait(Until.hasObject(By.textContains("숫자로 된 주소")), 8_000))
        shot("add-refused")
        ui { list.showAdd("Lance Remote ${office.address.origin}/") }
        assertTrue(device.wait(Until.hasObject(By.text("이 컴퓨터가 맞나요?")), 8_000))
        shot("confirm")
        assertEquals("nothing is saved before the person agrees", emptyList<SavedHost>(), Settings.hosts)
        press(By.text("연결하기"))
        until("open") { ui { it.current != null } }
        val session = ui { it.current!! }
        until("picture", 40) { playing(session) }
        assertEquals("사무실 PC", Settings.hosts.single().name)
    }

    @Test fun aSecondTapDoesNotHitWhatIsUnderneath() {
        until("answered") { device.hasObject(By.text("2번 모니터")) }
        val name = device.findObject(By.text("사무실 PC")).visibleCenter
        SystemClock.sleep(500)
        device.executeShellCommand("input tap ${name.x} ${name.y}")
        // The first tap opened the screen. The rest of a double tap would click on the computer.
        val down = SystemClock.uptimeMillis()
        val swallowed = ui { activity ->
            val event = android.view.MotionEvent.obtain(down, down, android.view.MotionEvent.ACTION_DOWN, name.x.toFloat(), name.y.toFloat(), 0)
            activity.findViewById<android.view.View>(R.id.sessionScreen).isVisible && TapGuard.swallows(event)
        }
        assertTrue(swallowed)
        SystemClock.sleep(600)
        val later = SystemClock.uptimeMillis()
        assertFalse(ui { TapGuard.swallows(android.view.MotionEvent.obtain(later, later, android.view.MotionEvent.ACTION_DOWN, 1f, 1f, 0)) })
    }

    @Test fun listKeepsTheLastPictureAndMonitor() {
        val session = open(office, "2")
        assertEquals("2", ui { session.displayId })
        device.pressBack()
        until("picture in the list") { ui { Thumbnails(it).load(office.address) != null } }
        until("monitor remembered") { Settings.hosts.first { it.address == office.address }.display == "2" }
        until("shown") { ui { a -> a.findViewById<android.view.ViewGroup>(R.id.list).let { l -> (0 until l.childCount).any { l.getChildAt(it).findViewById<android.view.View>(R.id.picture)?.isShown == true } } } }
        shot("list-pictures")
        val picture = ui { Thumbnails(it).load(office.address)!! }
        assertEquals(480, picture.width)
        assertEquals("the computer's own colour", 120, Color.blue(picture.getPixel(5, 5)), 12)
        ui { it.close(session) }
        press(By.text("사무실 PC"))
        until("same monitor") { office.offers.size == 2 }
        assertEquals("2", office.offers.last())
    }

    private fun assertEquals(what: String, expected: Int, actual: Int, tolerance: Int) = assertTrue("$what: $actual", kotlin.math.abs(expected - actual) <= tolerance)

    @Test fun aWidgetOpensTheScreensChosenForIt() {
        val context = instrumentation.targetContext
        val app = context.packageName
        device.executeShellCommand("appwidget grantbind --package $app --user 0")
        val home = AppWidgetHost(context, 7)
        val id = home.allocateAppWidgetId()
        fun setUp(number: Int) = ui { it.startActivity(Intent(it, WidgetActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, number)) }
        fun pressWidget() = device.executeShellCommand("am start -n $app/${MainActivity::class.java.name} -a ${ScreensWidget.OPEN} --ei ${AppWidgetManager.EXTRA_APPWIDGET_ID} $id")
        try {
            assertTrue(AppWidgetManager.getInstance(context).bindAppWidgetIdIfAllowed(id, ComponentName(context, ScreensWidget::class.java)))
            setUp(id)
            press(By.text("사무실 PC · 2"))
            press(By.text("매장 Mac"))
            shot("widget-choose")
            press(By.text("저장"))
            until("saved") { Settings.widget(id) != null }
            assertEquals(listOf("\n사무실 PC · 2, 매장 Mac", "${office.address.origin}\n2", "${shop.address.origin}\n"), Settings.widget(id))

            // What a later start of the app will read.
            val file = File(context.dataDir, "shared_prefs/settings.xml")
            until("written") { "widget$id" in file.readText() }
            file.copyTo(File(file.parentFile, "copy.xml"), overwrite = true)
            val (now, later) = listOf("settings", "copy").map { context.getSharedPreferences(it, 0).getString("widget$id", null) }
            context.deleteSharedPreferences("copy")
            assertEquals(now, later)

            // One that is open already goes on, and the third stays in the tabs.
            val other = open(office, "1")
            pressWidget()
            until("both screens", 40) { ui { it.sessions.size } == 3 && ui { it.sessions }.filter { it !== other }.all(::playing) }
            assertEquals(office.address to "2", ui { it.current!!.run { address to displayId } })
            shot("widget-opened")
            goHome()
            pressWidget()
            SystemClock.sleep(3_000)
            assertEquals(3, ui { it.sessions.size })
            assertEquals(listOf("1", "2"), office.offers.toList())
            assertEquals(1, shop.offers.size)

            // A name of its own outlives a turn of the phone, and a monitor can be taken out while its computer is off.
            ui { activity -> activity.sessions.toList().forEach(activity::close) }
            ScreensWidget.set(context, id, listOf("책상", "${office.address.origin}\n9"))
            setUp(id)
            assertTrue(device.wait(Until.hasObject(By.text("책상")), 8_000))
            device.setOrientationLeft()
            SystemClock.sleep(1_500)
            device.setOrientationNatural()
            SystemClock.sleep(1_500)
            assertTrue("the name after a turn", device.wait(Until.hasObject(By.text("책상")), 8_000))
            press(By.text("지금은 켜져 있지 않은 모니터"))
            press(By.text("사무실 PC · 1"))
            press(By.text("저장"))
            until("changed") { Settings.widget(id) == listOf("책상", "${office.address.origin}\n1") }

            // An update of the app emptied it, and the home screen missed the new content: opening the app brings the name back.
            val onHome = ui { home.createView(context, id, AppWidgetManager.getInstance(context).getAppWidgetInfo(id)) }
            fun shown() = ui { onHome.findViewById<TextView>(R.id.name)?.text?.toString() }
            ui { home.startListening() }
            goHome()
            AppWidgetManager.getInstance(context).updateAppWidget(id, RemoteViews(app, R.layout.widget_small).apply { setTextViewText(R.id.name, "-") })
            until("emptied") { shown() == "-" }
            comeBack()
            until("named again") { shown() == "책상" }
            ui { home.stopListening() }

            // Its computers are gone: it asks again. A number that is no widget of ours gets nothing.
            ui { activity -> activity.sessions.toList().forEach(activity::close) }
            Settings.hosts = emptyList()
            pressWidget()
            assertTrue(device.wait(Until.hasObject(By.textStartsWith("먼저 컴퓨터를 추가해")), 8_000))
            device.pressBack()
            setUp(id + 1_000)
            SystemClock.sleep(1_500)
            assertFalse(device.hasObject(By.text("화면 바로 열기")))
        } finally {
            home.deleteHost()
            device.executeShellCommand("appwidget revokebind --package $app --user 0")
        }
        until("forgotten") { Settings.widget(id) == null }
    }

    @Test fun aComputerThatHasNotLetThisPhoneInIsNotCalledOff() {
        office.letsIn = false
        try {
            val answer = runBlocking { HostClient.status(office.address) }
            assertEquals("사무실 PC" to "windows", answer?.run { name to platform })
        } finally {
            office.letsIn = true
        }
    }

    @Test fun theCodeOfThisPhoneIsSealed() {
        val context = instrumentation.targetContext
        val prefs = context.getSharedPreferences("settings", 0)
        val before = Settings.phoneCode
        try {
            prefs.edit().remove("phoneCodeSealed").putString("phoneCode", "from-2.5.109").commit()
            Settings.init(context)
            assertEquals("from-2.5.109", Settings.phoneCode)
            assertFalse("still readable", prefs.all.values.any { "from-2.5.109" in it.toString() })
            Settings.init(context) // the app starts again
            assertEquals("from-2.5.109", Settings.phoneCode)
            val sealed = prefs.getString("phoneCodeSealed", null)!!
            prefs.edit().putString("phoneCodeSealed", sealed.reversed()).commit()
            Settings.init(context)
            assertEquals("", Settings.phoneCode)
        } finally {
            Settings.phoneCode = before
        }
    }

    @Test fun helpAndLogNameNobody() {
        open(office)
        val dead = HostAddress("gone.tail0000.ts.net", 7443)
        runBlocking { HostClient.status(dead) }
        ui { it.showHelp() }
        assertTrue(device.wait(Until.hasObject(By.text("원격 컴퓨터가 응답하지 않아요")), 8_000))
        SystemClock.sleep(500)
        shot("help")
        press(By.text("원격 컴퓨터가 응답하지 않아요"))
        assertTrue(device.wait(Until.hasObject(By.textStartsWith("1. ")), 8_000))
        shot("help-steps")
        press(By.text("뒤로"))
        press(By.text("연결 기록"))
        assertTrue(device.wait(Until.hasObject(By.textContains("컴퓨터 이름과 주소, 접속 코드는")), 8_000))
        shot("log")
        val report = ui { Help.report(it) }
        android.util.Log.i("FakeHost", report)
        assertTrue(report, "연결됨" in report && "UnknownHostException" in report)
        for (secret in listOf("gone", "ts.net", "localhost", "사무실", "${office.address.port}")) assertFalse(secret, secret in report)
    }

    /** Everything still fits with the largest text and without animations. */
    @Test fun largeTextAndNoMotion() {
        try {
            device.executeShellCommand("settings put system font_scale 2.0")
            device.executeShellCommand("settings put global animator_duration_scale 0")
            until("large") { ui { it.resources.configuration.fontScale > 1.9f } }
            until("answered") { device.hasObject(By.text("2번 모니터")) }
            shot("large-list")
            val session = open(office)
            openKeyboard(session)
            shot("large-session")
            press(By.desc("더 보기"))
            assertTrue(device.wait(Until.hasObject(By.text("이 화면 닫기")), 8_000))
            shot("large-sheet")
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
            device.executeShellCommand("settings put global animator_duration_scale 1")
        }
    }

    @Test fun koreanFromTheSoftKeyboardArrivesComposed() {
        val session = open(office)
        // A real tap: the phone's keyboard only opens for one.
        tap(session, "dockKeyboard")
        until("text field") { js(session, "document.activeElement.id") == "\"softKeyboard\"" }
        until("keyboard") { ui { ViewCompat.getRootWindowInsets(it.window.decorView)!!.isVisible(WindowInsetsCompat.Type.ime()) } }
        shot("soft-keyboard")
        ui {
            val input = session.webView!!.onCreateInputConnection(EditorInfo())
            assertNotNull(input)
            for (step in listOf("ㅎ", "하", "한")) input.setComposingText(step, 1)
            input.finishComposingText()
            for (step in listOf("ㄱ", "그", "글")) input.setComposingText(step, 1)
            input.commitText("글", 1)
        }
        until({ "text at the computer: ${office.texts}" }) { office.texts.joinToString("") == "한글" }
    }

    /** Keyboards and mice plugged into the phone, played by Android's own uinput tool. */
    private inner class Plugged {
        private val lines = ArrayList<String>()

        fun device(id: Int, name: String, vararg bits: Pair<Int, List<Int>>) {
            lines += """{"id":$id,"command":"register","name":"$name","vid":6353,"pid":${16384 + id},"bus":"usb","configuration":[""" +
                bits.joinToString(",") { """{"type":${it.first},"data":${it.second}}""" } + "]}"
            pause(id, 1500)
        }

        fun mouse(id: Int) = device(id, "Test mouse", 100 to listOf(1, 2), 101 to listOf(0x110, 0x111, 0x112), 102 to listOf(0, 1, 8))

        fun pause(id: Int, duration: Int) { lines += """{"id":$id,"command":"delay","duration":$duration}""" }

        fun event(id: Int, type: Int, code: Int, value: Int) {
            lines += """{"id":$id,"command":"inject","events":[$type,$code,$value,0,0,0]}"""
            pause(id, 50)
        }

        /** Returns when everything has happened; the devices are unplugged then. */
        fun play() {
            val script = File(shots, "input-${lines.hashCode()}.json").apply { writeText(lines.joinToString("\n", postfix = "\n")) }
            device.executeShellCommand("uinput ${script.path}")
            script.delete()
        }
    }

    /**
     * A finger on something with this text or description. [press] finds things through accessibility, and
     * a WebView with accessibility on stops reporting a hovering mouse.
     */
    private fun finger(name: String) {
        fun find(view: View): View? = view.takeIf { it.isShown && ((it as? TextView)?.text?.toString() == name || it.contentDescription == name) }
            ?: (view as? ViewGroup)?.children?.firstNotNullOfOrNull(::find)
        fun place() = ui {
            WindowInspector.getGlobalWindowViews().firstNotNullOfOrNull(::find)?.let { view ->
                val at = IntArray(2).also(view::getLocationOnScreen)
                at[0] + view.width / 2f to at[1] + view.height / 2f
            }
        }
        until("$name on screen") { place() != null }
        SystemClock.sleep(700) // the sheet comes to rest
        val (x, y) = place()!!
        val down = SystemClock.uptimeMillis()
        for (action in listOf(MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP)) {
            instrumentation.sendPointerSync(MotionEvent.obtain(down, SystemClock.uptimeMillis(), action, x, y, 0).apply { source = InputDevice.SOURCE_TOUCHSCREEN })
        }
    }

    /** A keyboard and a mouse plugged into the phone: events pass through the system and its keyboard app. */
    @Test fun realKeyboardAndMouseReachTheComputer() {
        val session = open(office)
        until("viewer takes keys") { ui { session.takesKeys } }
        // A page must keep following the mouse after a menu was open over it.
        finger("더 보기")
        until("menu") { ui { !session.webView!!.hasWindowFocus() } }
        instrumentation.sendKeyDownUpSync(android.view.KeyEvent.KEYCODE_BACK)
        until("menu gone") { ui { session.webView!!.hasWindowFocus() && session.webView!!.isFocused } }
        val (ctrl, a, c, hangul) = listOf(29, 30, 46, 122)
        val (left, right, middle) = listOf(0x110, 0x111, 0x112)
        Plugged().run {
            device(1, "Test keyboard", 100 to listOf(1), 101 to (1..127).toList())
            for ((key, value) in listOf(a to 1, a to 0, ctrl to 1, c to 1, c to 0, ctrl to 0, hangul to 1, hangul to 0)) event(1, 1, key, value)
            mouse(2)
            // The pointer may start anywhere: up to the edge first, then down to the picture.
            repeat(30) { event(2, 2, 1, -100) }
            repeat(29) { event(2, 2, 1, 10) }
            for (button in listOf(left, right, middle)) for (value in listOf(1, 0)) event(2, 1, button, value)
            event(2, 2, 8, -1)
            pause(2, 500)
            play()
        }

        until({ "keys: ${office.keys}" }) { office.keys.size >= 8 }
        assertEquals(listOf("+KeyA", "-KeyA", "+ControlLeft", "+KeyC", "-KeyC", "-ControlLeft", "+Lang1", "-Lang1"), office.keys)
        until({ "buttons: ${office.clicks} wheel ${office.wheel} pointer ${office.lastPointer}" }) { office.clicks.size >= 6 && office.wheel > 0 && office.lastPointer.isNotEmpty() }
        assertEquals(listOf("+0", "-0", "+2", "-2", "+1", "-1"), office.clicks)
    }

    /** The mouse stays inside the remote screen: the app draws the pointer and passes everything on. */
    @Test fun aCapturedMouseDrivesTheComputer() {
        val session = open(office)
        until("viewer takes keys") { ui { session.takesKeys } }
        // The menu offers it only while a mouse is there; a second one moves once the first is captured.
        val waiting = Thread { Plugged().run { mouse(2); pause(2, 120_000); play() } }.apply { start() }
        until("a mouse") { android.view.InputDevice.getDeviceIds().any { InputDevice.getDevice(it)?.supportsSource(InputDevice.SOURCE_MOUSE) == true && !InputDevice.getDevice(it)!!.isVirtual } }
        finger("더 보기")
        finger("마우스를 이 화면에서만 쓰기")
        until("captured") { ui { it.findViewById<android.view.View>(R.id.panes).hasPointerCapture() && it.findViewById<android.view.View>(R.id.pointer).isVisible } }
        Plugged().run {
            mouse(3)
            repeat(14) { event(3, 2, 1, -30) } // from the middle up to the picture
            repeat(4) { event(3, 2, 0, 20) }
            for (button in listOf(0x110, 0x111)) for (value in listOf(1, 0)) event(3, 1, button, value)
            event(3, 2, 8, -1)
            pause(3, 1_000)
            play()
        }
        until({ "clicks ${office.clicks} wheel ${office.wheel} pointer ${office.lastPointer}" }) { office.clicks.size >= 4 && office.wheel > 0 && office.lastPointer.isNotEmpty() }
        shot("captured-mouse")
        assertEquals(listOf("+0", "-0", "+2", "-2"), office.clicks)
        device.pressBack()
        until("free again") { ui { !it.findViewById<android.view.View>(R.id.panes).hasPointerCapture() } }
        assertTrue("Back only let the mouse go", ui { it.findViewById<android.view.View>(R.id.sessionScreen).isVisible })
        device.executeShellCommand("pkill uinput")
        waiting.join(20_000)
    }

    /** Only with `-e qr <port>`: the emulator's camera looks at a code for https://localhost:<port>. */
    @Test fun scanningTheCodeOnTheWall() {
        val port = InstrumentationRegistry.getArguments().getString("qr")?.toInt()
        org.junit.Assume.assumeNotNull(port)
        val counter = FakeHost("계산대 PC", "windows", port = port!!)
        try {
            ui { Settings.hosts = emptyList(); it.recreate() }
            device.executeShellCommand("pm grant ${instrumentation.targetContext.packageName} android.permission.CAMERA")
            press(By.text("QR 찍기"))
            assertTrue(device.wait(Until.hasObject(By.textContains("QR")), 8_000))
            shot("scan")
            if (!device.wait(Until.hasObject(By.text("이 컴퓨터가 맞나요?")), 90_000)) { shot("scan-late"); throw AssertionError("not read") }
            shot("scan-confirm")
            press(By.text("연결하기"))
            until("picture", 40) { ui { it.current }?.let(::playing) == true }
            assertEquals("계산대 PC", Settings.hosts.single().name)
        } finally {
            counter.close()
        }
    }

    @Test fun filesGoBothWays() {
        val session = open(office)
        val file = File(instrumentation.targetContext.cacheDir, "updates/보고서.txt").apply { parentFile!!.mkdirs(); writeText("파일 내용") }
        ui { it.send(office.address, listOf(android.net.Uri.fromFile(file))) }
        until("upload") { office.uploads.isNotEmpty() }
        assertEquals("보고서.txt" to "파일 내용", office.uploads.single())

        js(session, "(() => { const a = document.createElement('a'); a.href = '/api/files/download?token=1'; a.download = ''; document.body.append(a); a.click(); })()")
        val downloads = android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI
        val resolver = instrumentation.targetContext.contentResolver
        until("download") {
            resolver.query(downloads, arrayOf("_display_name", "_size"), "_display_name like '보고서%'", null, null)!!.use { it.moveToFirst() && it.getLong(1) == 6L }
        }
        resolver.delete(downloads, "_display_name like '보고서%'", null)
    }

    @Test fun pageCannotLeaveTheViewerOrReadTheClipboardUnasked() {
        val session = open(office)
        js(session, "location.href = 'https://example.com/'")
        SystemClock.sleep(1500)
        assertTrue(js(session, "location.href").startsWith("\"${office.address.origin}/"))
        js(session, "window.__clip = 'waiting'; trNative.clipboardRead().then(t => __clip = 'read', e => __clip = e.message)")
        SystemClock.sleep(500)
        assertEquals("\"not allowed\"", js(session, "window.__clip"))
        assertFalse(session.parked)
    }

    @Test fun onlyThisAppSignedTheSameWayCanUpdateIt() {
        val context = instrumentation.targetContext
        val same = File(context.applicationInfo.sourceDir)
        assertTrue(UpdateInstall.isUpdate(context, same, installed = BuildConfig.VERSION_CODE - 1L))
        assertFalse("the version that is running", UpdateInstall.isUpdate(context, same))
        assertFalse("another app", UpdateInstall.isUpdate(context, File(instrumentation.context.applicationInfo.sourceDir), installed = 0))
        assertFalse("another certificate", UpdateInstall.isUpdate(context, File(context.packageManager.getApplicationInfo("com.android.settings", 0).sourceDir), installed = 0))
        // A made-up signature: this Android really checks Ed25519 instead of skipping it.
        assertFalse(Updates.isSigned("{\"a\":1,\"signature\":\"${"A".repeat(86)}==\"}"))
    }

    @Test fun choicesInTheViewerMenuAreRemembered() {
        val session = open(office)
        js(session, "trNative.settingsChanged({ keymap: 'swap', capsHangul: true })")
        until("saved") { Settings.keymap == "swap" && Settings.capsHangul }
        Settings.capsHangul = false
    }

    @Test fun untrustedCertificateStopsTheSession() {
        // The debug build trusts this certificate for localhost only.
        val other = HostAddress("127.0.0.1", office.address.port)
        val session = ui { it.open(SavedHost(other, "가짜", null), null); it.current!! }
        until("certificate problem") { ui { session.problem == Session.Problem.CERTIFICATE } }
        assertEquals(0, office.offers.size)
        shot("certificate")
    }

    @Test fun aShortVisitToAnotherAppKeepsTheConnection() {
        val session = open(office)
        goHome()
        val services = "dumpsys activity services ${instrumentation.targetContext.packageName}/.KeepAliveService"
        until("keep-alive service") { "isForeground=true" in device.executeShellCommand(services) }
        SystemClock.sleep(8_000)
        comeBack()
        until("picture") { ui { it.hasWindowFocus() } && playing(session) }
        until("service gone") { "isForeground=true" !in device.executeShellCommand(services) }
        SystemClock.sleep(2_000)
        office.expectNoNeedlessOffer()
    }

    /** A file on its way, from the app or from the page, keeps the session after the three minutes. */
    @Test fun aFileOnItsWayKeepsTheSession() {
        val session = open(office)
        fun expire(): Boolean? {
            var busy: Boolean? = null
            ui { KeepAliveService.onExpire!!.invoke { busy = it } }
            until("answer") { busy != null }
            return busy
        }
        val fromPage = "(() => { const d = new DataTransfer(); d.items.add(new File(['x'.repeat(6e6)], 'big.txt')); window.dispatchEvent(new DragEvent('drop', { dataTransfer: d, bubbles: true, cancelable: true })); })()"
        val file = File(instrumentation.targetContext.cacheDir, "updates/a.txt").apply { parentFile!!.mkdirs(); writeText("a") }
        for (send in listOf({ ui { it.send(office.address, listOf(android.net.Uri.fromFile(file))) } }, { js(session, fromPage); Unit })) {
            val gate = CountDownLatch(1)
            office.uploadGate = gate
            val before = office.uploads.size
            send()
            SystemClock.sleep(1_500)
            goHome()
            SystemClock.sleep(1_000)
            assertEquals(true, expire())
            assertFalse("stays while the file is on its way", ui { session.parked })
            gate.countDown()
            until("arrived") { office.uploads.size == before + 1 }
            if (before == 0) { comeBack(); until("in front") { ui { it.hasWindowFocus() } } }
        }
        until("idle now") { expire() == false }
        assertTrue(ui { session.parked })
    }

    /** A page that no longer answers must not keep the notification and the battery busy. */
    @Test fun aHungPageDoesNotKeepTheApp() {
        val session = open(office)
        ui { session.js("for (const end = Date.now() + 12000; Date.now() < end;);") }
        SystemClock.sleep(500)
        var busy: Boolean? = null
        ui { session.transferring { busy = it } }
        until("an answer without the page", 8) { busy == false }
    }

    /** Taking a screen off must also give its memory back. */
    @Test fun closedScreensAreFreed() {
        fun pages(): Int {
            Runtime.getRuntime().gc() // it counts objects, also those nobody holds any more
            return Regex("WebViews: +(\\d+)").find(device.executeShellCommand("dumpsys meminfo ${instrumentation.targetContext.packageName}"))!!.groupValues[1].toInt()
        }
        val before = pages()
        repeat(2) { val session = open(office); ui { it.close(session) }; SystemClock.sleep(500) }
        // The check whether a page has started holds it for 12 s.
        until({ "pages left: ${pages()}, before $before" }, 25) { pages() <= before }
    }

    /** The app's own page is the only one that gets the bridge; one that does not start is told, not replaced. */
    @Test fun thePageOfTheComputerIsNeverUsed() {
        val session = open(office)
        js(session, "window.__status = 0; fetch('/evil.js').then(r => __status = r.status)")
        until("answered") { js(session, "__status") == "404" }
        ui {
            Session::class.java.getDeclaredField("state").apply { isAccessible = true }.set(session, null)
            session.webView!!.run { webViewClient.onPageFinished(this, url) }
        }
        until("told", 20) { ui { session.problem == Session.Problem.SILENT } }
        shot("silent")
        assertEquals("the computer was only asked for data", emptyList<String>(), office.pages)
        press(By.text("다시 연결하기"))
        until("works again", 40) { ui { session.problem == null } && playing(session) }
    }

    /** Even a script that already runs in our page cannot bring in a page or a worker of the computer's, which would share the bridge. */
    @Test fun theComputerAnswersWithDataOnly() {
        for (attack in listOf(
            "document.body.append(Object.assign(document.createElement('iframe'), { src: '/api/page.html?frame' }))",
            "document.body.append(Object.assign(document.createElement('object'), { data: '/api/page.html?object' }))",
            "document.body.append(Object.assign(document.createElement('iframe'), { name: 'inner' })); $FORM.target = 'inner'; f.action += 'frame-post'; f.submit()",
            "$FORM.action += 'post'; f.submit()",
            "history.pushState(null, '', '/api/page.html?address'); location.reload()",
            "navigator.serviceWorker.register('/api/worker.js', { scope: '/' }).then(() => navigator.serviceWorker.ready).then(() => location.reload())",
        )) {
            val session = open(office)
            js(session, "{ $attack }; 0")
            SystemClock.sleep(5_000)
            ui { it.close(session) }
        }
        assertEquals(emptyList<String>(), FakeHost.diary.filter { "ran=" in it }.map { it.substringAfter("ran=") })
    }

    /** Leaving and coming straight back: Android ends an app whose service was promised and never shown. */
    @Test fun comingStraightBackDoesNotEndTheApp() {
        repeat(5) {
            ui { KeepAliveService.start(it); KeepAliveService.stop(it) }
            SystemClock.sleep(400)
        }
        assertTrue(device.hasObject(By.text("사무실 PC")))
    }

    @Test fun sessionsPauseInTheBackgroundLimitAndReconnect() {
        val session = open(office)
        goHome()
        SystemClock.sleep(1_000)
        ui { KeepAliveService.onExpire!!.invoke {} }
        until("closed") { ui { session.parked } }
        comeBack()
        until("reconnected") { office.offers.size == 2 }
        until("picture") { playing(session) }
        assertTrue(ui { it.findViewById<android.view.View>(R.id.sessionScreen).isVisible })
    }

    @Test fun lastUsedFirstAndTheScreensSeenTogetherComeBack() {
        until("answered") { device.hasObject(By.text("2번 모니터")) }
        fun top(name: String) = device.findObject(By.text(name)).visibleBounds.top
        assertTrue(top("사무실 PC") < top("매장 Mac"))
        val second = open(shop)
        val first = open(office)
        open(shop)
        ui { it.split(2); it.onBackPressedDispatcher.onBackPressed() }
        ui { it.close(first); it.close(second) }
        until("the one used last is on top") { device.hasObject(By.text("지난번에 함께 보던 화면이 있어요")) && top("매장 Mac") < device.findObjects(By.text("사무실 PC")).maxOf { it.visibleBounds.top } }
        shot("list-together")
        press(By.text("다시 열기"))
        until("both again", 40) { ui { a -> a.sessions.size == 2 && a.sessions.all { it.view.isShown } } && ui { it.sessions.toList() }.all(::playing) }
        assertEquals(shop.address, ui { it.current!!.address })
    }

    @Test fun theScannerSaysWhatToDoAboveTheNavigationBar() {
        device.executeShellCommand("pm grant ${instrumentation.targetContext.packageName} android.permission.CAMERA")
        ui { Settings.hosts = emptyList(); it.recreate() }
        press(By.text("QR 찍기"))
        val prompt = device.wait(Until.findObject(By.text(instrumentation.targetContext.getString(R.string.scan_prompt))), 8_000)
        shot("scan-prompt")
        val bar = ui { ViewCompat.getRootWindowInsets(it.window.decorView)!!.getInsetsIgnoringVisibility(WindowInsetsCompat.Type.navigationBars()).bottom }
        val text = prompt.visibleBounds
        device.pressBack()
        assertTrue("$text ends above the bar, $bar high", text.bottom <= device.displayHeight - bar)
    }

    @Test fun theScreenFollowsThePhonesLanguageAndIsEnglishElsewhere() {
        fun on(vararg tags: String) = instrumentation.targetContext.createConfigurationContext(
            Configuration().apply { setLocales(LocaleList.forLanguageTags(tags.joinToString(","))) }).getString(R.string.language_code)
        assertEquals("ko", on("ko-KR"))
        assertEquals("ja", on("ja-JP"))
        for (tag in listOf("zh-CN", "zh-SG", "zh-Hans-CN", "zh-Hans-HK")) assertEquals(tag, "zh-Hans", on(tag))
        for (tag in listOf("zh-TW", "zh-HK", "zh-MO", "zh-Hant-TW", "zh-Hant-HK")) assertEquals(tag, "zh-Hant", on(tag))
        for (tag in listOf("en-US", "de-DE", "fr-FR", "th-TH")) assertEquals(tag, "en", on(tag))
        assertEquals("the first language counts", "en", on("en-US", "ko-KR"))
    }

    @Test fun aLanguageChosenInTheAppIsOnThePageToo() {
        val session = open(shop)
        try {
            for ((code, back) in mapOf("ja" to "戻る", "zh-Hans" to "返回", "zh-Hant" to "返回", "en" to "Back", "ko" to "뒤로")) {
                ui { AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(code)) }
                until("the app in $code") { ui { it.getString(R.string.language_code) } == code }
                assertEquals(back, ui { it.getString(R.string.back) })
                until("the page in $code") { js(session, "document.documentElement.lang") == "\"$code\"" }
            }
            assertTrue("the session went on", ui { it.current } === session && playing(session))
        } finally {
            ui { AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags("ko")) }
        }
    }

    @Test fun computerNamesAreWholeWithLargerText() {
        try {
            device.executeShellCommand("wm density 480")
            device.executeShellCommand("settings put system font_scale 1.3")
            until("narrow") { ui { it.resources.configuration.run { screenWidthDp == 360 && fontScale > 1.2f } } }
            until("answered") { device.hasObject(By.text("2번 모니터")) }
            shot("list-360-large")
            ui { activity ->
                val names = java.util.ArrayList<View>().also { activity.findViewById<View>(R.id.root).findViewsWithText(it, "사무실 PC", View.FIND_VIEWS_WITH_TEXT) }.filterIsInstance<TextView>().filter { it.id == R.id.name }
                assertTrue("in the list", names.isNotEmpty())
                for (name in names) assertEquals("${name.text} is whole", 0, name.layout.getEllipsisCount(0))
            }
        } finally {
            device.executeShellCommand("settings put system font_scale 1.0")
            device.executeShellCommand("wm density reset")
        }
    }

    /** Both names can be read on the narrowest phones, and nothing the bar lost is out of reach. */
    @Test fun twoTabsFitAt360dp() {
        try {
            device.executeShellCommand("wm density 480")
            until("narrow") { ui { it.resources.configuration.screenWidthDp == 360 } }
            open(office)
            open(shop)
            ui { it.split(2) }
            until("tabs") { ui { it.findViewById<android.view.ViewGroup>(R.id.tabs).childCount == 2 } }
            shot("tabs-360")
            ui { activity ->
                val tabs = activity.findViewById<android.view.ViewGroup>(R.id.tabs)
                assertTrue("no scrolling", tabs.width <= (tabs.parent as android.view.View).width)
                for (index in 0 until 2) {
                    val lines = (tabs.getChildAt(index) as android.view.ViewGroup).getChildAt(1) as android.view.ViewGroup
                    val name = lines.getChildAt(0) as android.widget.TextView
                    assertEquals("${name.text} is whole", 0, name.layout.getEllipsisCount(0))
                }
            }
            press(By.desc("더 보기"))
            for (row in listOf("화면 나눠 보기", "전체 화면")) assertTrue(row, device.wait(Until.hasObject(By.text(row)), 5_000))
            shot("more-360")
            press(By.text("전체 화면"))
            until("full screen") { ui { !it.findViewById<android.view.View>(R.id.sessionBar).isVisible } }
        } finally {
            device.executeShellCommand("wm density reset")
        }
    }

    /** On a small old phone both ways to add the first computer are there without scrolling, whatever else there is to say. */
    @Test fun firstStepsFitASmallPhone() {
        try {
            device.executeShellCommand("wm size 720x1280")
            device.executeShellCommand("wm density 320")
            until("small") { ui { it.resources.configuration.run { screenWidthDp == 360 && screenHeightDp <= 640 } } }
            Settings.hosts = emptyList()
            ui { it.recreate() }
            until("first step") { ui { it.findViewById<View>(R.id.type)?.isShown == true } }
            ui { it.updater.found = Release("9.9.9", "", "", ""); it.computers.render() }
            SystemClock.sleep(3_000) // Size and density are two changes, each with its own animation.
            shot("first-start-small")
            ui {
                val seen = android.graphics.Rect()
                val end = it.window.decorView.height - ViewCompat.getRootWindowInsets(it.window.decorView)!!.getInsets(WindowInsetsCompat.Type.systemBars()).bottom
                for (id in listOf(R.id.scan, R.id.type)) it.findViewById<View>(id).run { assertTrue("whole button", getGlobalVisibleRect(seen) && seen.height() == height && seen.bottom <= end) }
            }
        } finally {
            device.executeShellCommand("wm density reset")
            device.executeShellCommand("wm size reset")
        }
    }

    @Test fun clipboardGoesBothWaysAfterATouch() {
        val session = open(office)
        val clipboard = instrumentation.targetContext.getSystemService(android.content.ClipboardManager::class.java)
        js(session, "window.__done = ''; trNative.clipboardWrite('컴퓨터에서 온 글').then(() => __done = 'written', e => __done = e.message)")
        until("written") { js(session, "__done") == "\"written\"" }
        assertEquals("컴퓨터에서 온 글", ui { clipboard.primaryClip!!.getItemAt(0).text.toString() })
        ui { clipboard.setPrimaryClip(android.content.ClipData.newPlainText(null, "휴대폰에서 복사한 글")) }
        tap(session, "stage")
        js(session, "window.__clip = ''; trNative.clipboardRead().then(t => __clip = t, e => __clip = e.message)")
        until("read") { js(session, "__clip") == "\"휴대폰에서 복사한 글\"" }
    }

    /** Sound from the computer plays, and stops when the person says so. */
    @Test fun soundPlaysAndCanBeSilenced() {
        val target = instrumentation.targetContext.packageName
        device.executeShellCommand("pm grant $target android.permission.RECORD_AUDIO") // the fake computer's sound is this device's silent microphone
        val radio = FakeHost("라디오 PC", "linux", sound = true).apply { save() }
        try {
            val session = open(radio)
            fun heard() = js(session, "[...document.querySelectorAll('video, audio')].some(m => m.srcObject && m.srcObject.getAudioTracks().some(t => t.enabled) && !m.muted && !m.paused)") == "true"
            until("sound") { heard() }
            fun players() = device.executeShellCommand("dumpsys audio").lines().filter { "AudioPlaybackConfiguration" in it && "u/pid:${android.os.Process.myUid()}/" in it && "state:started" in it }
            until({ "a playing track: ${device.executeShellCommand("dumpsys audio").lines().filter { "AudioPlaybackConfiguration" in it }}" }) { players().isNotEmpty() }
            press(By.desc("더 보기"))
            press(By.text("소리 끄기"))
            until("silent") { !heard() }
        } finally {
            radio.close()
        }
    }

    /** The help page of each problem has a button for it, and the log can be handed on. */
    @Test fun everyProblemHasItsButton() {
        ui { it.showHelp() }
        for ((problem, button) in listOf("원격 컴퓨터가 응답하지 않아요" to "다시 연결해 보기", "Tailscale이 꺼지거나 연결되지 않아요" to "Tailscale 설치하기",
            "원격 컴퓨터에 Lance Remote를 아직 설치하지 않았어요" to "설치 주소 보내기", "화면이 자꾸 끊겨요" to "와이파이 설정 열기",
            "다른 기기가 쓰고 있다고 나와요" to "다시 연결해 보기", "보안 인증서를 확인할 수 없다고 나와요" to "날짜와 시간 설정 열기")) {
            press(By.text(problem))
            assertTrue(button, device.wait(Until.hasObject(By.text(button)), 5_000))
            if (problem.startsWith("컴퓨터에")) shot("help-install")
            press(By.text("뒤로"))
        }
        press(By.text("보안 인증서를 확인할 수 없다고 나와요"))
        press(By.text("날짜와 시간 설정 열기"))
        assertTrue(device.wait(Until.hasObject(By.pkg("com.android.settings")), 8_000))
        comeBack()
        val checks = office.statusChecks.get()
        ui { it.showHelp() }
        press(By.text("원격 컴퓨터가 응답하지 않아요"))
        press(By.text("다시 연결해 보기"))
        until("asked again") { office.statusChecks.get() > checks }
    }

    private companion object {
        const val FORM = "const f = document.body.appendChild(Object.assign(document.createElement('form'), { method: 'post', action: '/api/page.html?' })); f"

        /** Tells the computer what the page sees and decides; changes nothing. After lane/web's second-offer trace. */
        const val TRACE = """(() => {
  const { fetch } = window;
  const note = (...what) => { fetch('/api/trace?' + encodeURIComponent([Math.round(performance.now()), document.visibilityState, ...what].join(' '))).catch(() => {}); };
  note('trace');
  document.addEventListener('visibilitychange', () => note('visibility'), true);
  addEventListener('pagehide', () => note('pagehide'), true);
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'contextmenu']) addEventListener(type, (e) => note(type, e.button, e.buttons, Math.round(e.clientX), Math.round(e.clientY), e.target.id || e.target.tagName), true);
  for (const type of ['click', 'focusin', 'focusout']) addEventListener(type, (e) => note(type, e.target.id || e.target.tagName, document.getElementById('softKeyboard')?.inputMode), true);
  window.fetch = (url, ...rest) => { if (String(url).includes('/api/offer')) note('OFFER', new Error().stack.split('\n').slice(2, 7).map((l) => l.trim().replace(/https:.*\//, '')).join(' < ')); return fetch(url, ...rest); };
  const { getStats } = RTCPeerConnection.prototype;
  const names = new WeakMap(); let n = 0;
  RTCPeerConnection.prototype.getStats = async function (...args) {
    if (!names.has(this)) {
      const name = 'pc' + ++n;
      names.set(this, name);
      note(name, this.connectionState);
      for (const type of ['connectionstatechange', 'iceconnectionstatechange']) this.addEventListener(type, () => note(name, type.slice(0, 3), this.connectionState, this.iceConnectionState));
    }
    const stats = await getStats.apply(this, args);
    for (const r of stats.values()) if (r.type === 'inbound-rtp' && r.kind === 'video') note(names.get(this), 'decoded', r.framesDecoded, 'packets', r.packetsReceived, 'presented', document.getElementById('screen').getVideoPlaybackQuality().totalVideoFrames);
    return stats;
  };
  const { nudge } = trViewer;
  trViewer.nudge = (why) => { note('nudge', why); return nudge(why); };
})();"""
    }
}
