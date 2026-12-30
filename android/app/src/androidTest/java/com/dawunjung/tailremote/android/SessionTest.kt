package com.dawunjung.tailremote.android

import android.content.pm.ActivityInfo
import android.graphics.Color
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyEvent
import android.view.inputmethod.EditorInfo
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.test.core.app.ActivityScenario
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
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

    /** A failure on a machine far away must explain itself. */
    @get:Rule val explain = TestRule { test, _ ->
        object : Statement() {
            override fun evaluate() = try {
                FakeHost.startDiary()
                test.evaluate()
            } catch (failure: Throwable) {
                throw AssertionError("${failure.message}\n--- what happened, in seconds\n${FakeHost.diary.joinToString("\n")}\n---", failure)
            }
        }
    }

    @Before fun start() {
        // The screens under test are the Korean ones, whatever the device speaks.
        device.executeShellCommand("cmd locale set-app-locales ${instrumentation.targetContext.packageName} --locales ko-KR")
        device.executeShellCommand("settings put secure show_ime_with_hard_keyboard 1")
        Settings.init(instrumentation.targetContext)
        Settings.hosts = emptyList()
        Settings.lastUpdateCheck = System.currentTimeMillis()
        Settings.keymap = "raw"
        Settings.keyRow = RowKeys.DEFAULT
        Settings.shortcuts = emptyList()
        Settings.padShown = false
        Settings.padPlace = 0.5f to 0.8f
        Thumbnails(instrumentation.targetContext).clear()
        office = FakeHost("사무실 PC", "windows", monitors = 2).apply { save() }
        shop = FakeHost("매장 Mac", "macos", color = Color.rgb(112, 58, 78)).apply { save() }
        scenario = ActivityScenario.launch(MainActivity::class.java)
    }

    @After fun stop() {
        scenario.close()
        office.close()
        shop.close()
        device.setOrientationNatural()
        device.unfreezeRotation()
    }

    private fun <T> ui(block: (MainActivity) -> T): T {
        var result: Result<T>? = null
        scenario.onActivity { result = runCatching { block(it) } }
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

    private fun tap(session: Session, id: String) {
        val at = js(session, "(r => [(r.left + r.width / 2) * devicePixelRatio, (r.top + r.height / 2) * devicePixelRatio].join())(document.getElementById('$id').getBoundingClientRect())")
        val (x, y) = at.trim('"').split(',').map { it.toFloat().toInt() }
        val corner = IntArray(2).also { ui { _ -> session.webView!!.getLocationOnScreen(it) } }
        device.click(corner[0] + x, corner[1] + y)
    }

    /** The picture is playing, whichever viewer runs. */
    private fun playing(session: Session) = ui { session.webView != null } &&
        js(session, "[...document.querySelectorAll('video')].some(v => v.videoWidth > 0 && v.currentTime > 0)") == "true"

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
        device.findObject(selector).click()
    }

    private val keyboardShown get() = ui { ViewCompat.getRootWindowInsets(it.window.decorView)!!.isVisible(WindowInsetsCompat.Type.ime()) }

    private fun openKeyboard(session: Session) {
        tap(session, "dockKeyboard")
        until("keyboard") { keyboardShown }
        until("key row") { ui { it.findViewById<android.view.View>(R.id.keyRow).isShown } }
        SystemClock.sleep(600)
    }

    @Test fun listShowsWhatEachComputerAnswers() {
        until("both computers answered") { device.hasObject(By.textContains("모니터 2개")) }
        shot("list")
        try {
            device.executeShellCommand("cmd uimode night yes")
            until("dark") { ui { it.resources.configuration.isNightModeActive } }
            until("list again") { device.hasObject(By.textContains("모니터 2개")) }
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
        assertEquals(1, office.offers.size)
        assertEquals(1, shop.offers.size)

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
            until("both computers answered") { device.hasObject(By.textContains("모니터 2개")) }
            press(By.textContains("모니터 2개"))
            press(By.text("모니터 모두 열기"))
            until("both monitors") { office.offers.sorted() == listOf("1", "2") }
            ui { it.split(4) }
            open(shop)
            until("three pictures") { ui { it.sessions.toList() }.all(::playing) }
            device.findObject(By.desc("특수 키")).click()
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
        device.findObject(By.text("Tab")).click(700)
        assertEquals("the finger that held it presses nothing", emptyList<String>(), office.keys)
        shot("key-row-hold")
        assertTrue(device.hasObject(By.text("Win+Tab")))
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
        until({ "still held: ${office.keys}" }) { office.keys.count { it == "+Tab" } == 2 && office.keys.last() == "+ControlLeft" }
        shot("key-row-locked")
        device.findObject(By.text("Ctrl")).click()
        until({ "let go: ${office.keys}" }) { office.keys.last() == "-ControlLeft" }
        office.keys.clear()
        // Arrows repeat while held.
        device.findObject(By.text("←")).click(1_200)
        until({ "repeats: ${office.keys.size}" }) { office.keys.count { it == "+ArrowLeft" } >= 5 }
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

    @Test fun ownShortcutsOrderAndArrowPad() {
        val session = open(shop)
        press(By.desc("특수 키"))
        press(By.desc("키 더 보기"))
        press(By.text("단축키 만들기"))
        press(By.text("Shift"))
        press(By.text("⌘"))
        device.findObject(By.clazz("android.widget.EditText")).text = "ㄴ"
        shot("make-shortcut")
        press(By.text("⌘⇧S 추가하기"))
        assertEquals(RowKeys.DEFAULT + "Primary+ShiftLeft+KeyS", Settings.keyRow)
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

    @Test fun networkChangesAreHeardOnce() {
        val session = open(office)
        js(session, "window.__nudges = []; const n = trViewer.nudge; trViewer.nudge = (why) => { __nudges.push(why); n(why); }")
        SystemClock.sleep(2_000)
        assertEquals("[]", js(session, "__nudges"))
        try {
            device.executeShellCommand("svc wifi disable")
            until("heard", 20) { js(session, "__nudges.length") != "0" }
            device.executeShellCommand("svc wifi enable")
            until("heard again", 40) { js(session, "__nudges.length").toInt() >= 2 }
            SystemClock.sleep(3_000)
            android.util.Log.i("FakeHost", "nudges ${js(session, "__nudges")}")
            assertTrue("few: ${js(session, "__nudges")}", js(session, "__nudges.length").toInt() <= 4)
            assertTrue(playing(session))
        } finally {
            device.executeShellCommand("svc wifi enable")
        }
        js(session, "__nudges.length = 0")
        until("settled") { playing(session) }
        val connections = office.offers.size
        device.pressHome()
        SystemClock.sleep(1_500)
        device.executeShellCommand("am start -n ${instrumentation.targetContext.packageName}/${MainActivity::class.java.name}")
        until("resume") { "resume" in js(session, "__nudges") }
        SystemClock.sleep(2_000)
        assertEquals("coming back alone does not reconnect", connections, office.offers.size)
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
        ui { list.showAdd("TailRemote ${office.address.origin}/") }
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
        until("answered") { device.hasObject(By.textContains("모니터 2개")) }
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

    @Test fun helpAndLogNameNobody() {
        open(office)
        val dead = HostAddress("gone.tail0000.ts.net", 7443)
        runBlocking { HostClient.status(dead) }
        ui { it.showHelp() }
        assertTrue(device.wait(Until.hasObject(By.text("컴퓨터가 응답하지 않아요")), 8_000))
        SystemClock.sleep(500)
        shot("help")
        press(By.text("컴퓨터가 응답하지 않아요"))
        assertTrue(device.wait(Until.hasObject(By.textStartsWith("1. ")), 8_000))
        shot("help-steps")
        press(By.text("뒤로"))
        press(By.text("연결 기록"))
        assertTrue(device.wait(Until.hasObject(By.textContains("컴퓨터 이름과 주소, 암호는")), 8_000))
        shot("log")
        val report = ui { Help.report(it) }
        android.util.Log.i("FakeHost", report)
        assertTrue(report, "연결됨" in report && "UnknownHostException" in report)
        for (secret in listOf("gone", "ts.net", "localhost", "사무실", "${office.address.port}")) assertFalse(secret, secret in report)
    }

    /** Everything still fits with the largest text and without animations. */
    @Test fun largeTextAndNoMotion() {
        try {
            device.executeShellCommand("settings put system font_scale 1.8")
            device.executeShellCommand("settings put global animator_duration_scale 0")
            until("large") { ui { it.resources.configuration.fontScale > 1.7f } }
            until("answered") { device.hasObject(By.textContains("모니터 2개")) }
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

    /** A keyboard and a mouse plugged into the phone: events pass through the system and its keyboard app. */
    @Test fun realKeyboardAndMouseReachTheComputer() {
        val session = open(office)
        until("viewer takes keys") { ui { session.takesKeys } }
        val lines = ArrayList<String>()
        fun device(id: Int, name: String, vararg bits: Pair<Int, List<Int>>) {
            lines += """{"id":$id,"command":"register","name":"$name","vid":6353,"pid":${16384 + id},"bus":"usb","configuration":[""" +
                bits.joinToString(",") { """{"type":${it.first},"data":${it.second}}""" } + "]}"
            lines += """{"id":$id,"command":"delay","duration":1500}"""
        }
        fun event(id: Int, type: Int, code: Int, value: Int) {
            lines += """{"id":$id,"command":"inject","events":[$type,$code,$value,0,0,0]}"""
            lines += """{"id":$id,"command":"delay","duration":50}"""
        }
        val (ctrl, a, c, hangul) = listOf(29, 30, 46, 122)
        val (left, right, middle) = listOf(0x110, 0x111, 0x112)
        device(1, "Test keyboard", 100 to listOf(1), 101 to (1..127).toList())
        for ((key, value) in listOf(a to 1, a to 0, ctrl to 1, c to 1, c to 0, ctrl to 0, hangul to 1, hangul to 0)) event(1, 1, key, value)
        device(2, "Test mouse", 100 to listOf(1, 2), 101 to listOf(left, right, middle), 102 to listOf(0, 1, 8))
        repeat(5) { event(2, 2, 1, -40) } // from the middle up to the picture
        for (button in listOf(left, right, middle)) for (value in listOf(1, 0)) event(2, 1, button, value)
        event(2, 2, 8, -1)
        lines += """{"id":2,"command":"delay","duration":500}"""
        val script = File(shots, "input.json").apply { writeText(lines.joinToString("\n", postfix = "\n")) }
        this.device.executeShellCommand("uinput ${script.path}")
        script.delete()

        until({ "keys: ${office.keys}" }) { office.keys.size >= 8 }
        assertEquals(listOf("+KeyA", "-KeyA", "+ControlLeft", "+KeyC", "-KeyC", "-ControlLeft", "+Lang1", "-Lang1"), office.keys)
        until({ "buttons: ${office.clicks} wheel ${office.wheel} pointer ${office.lastPointer}" }) { office.clicks.size >= 6 && office.wheel > 0 }
        assertEquals(listOf("+0", "-0", "+2", "-2", "+1", "-1"), office.clicks)
        assertTrue(office.lastPointer.isNotEmpty())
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
        assertTrue(Updater.isUpdate(context, same, installed = BuildConfig.VERSION_CODE - 1L))
        assertFalse("the version that is running", Updater.isUpdate(context, same))
        assertFalse("another app", Updater.isUpdate(context, File(instrumentation.context.applicationInfo.sourceDir), installed = 0))
        assertFalse("another certificate", Updater.isUpdate(context, File(context.packageManager.getApplicationInfo("com.android.settings", 0).sourceDir), installed = 0))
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
        device.pressHome()
        val services = "dumpsys activity services ${instrumentation.targetContext.packageName}/.KeepAliveService"
        until("keep-alive service") { "isForeground=true" in device.executeShellCommand(services) }
        SystemClock.sleep(8_000)
        device.executeShellCommand("am start -n ${instrumentation.targetContext.packageName}/${MainActivity::class.java.name}")
        until("picture") { ui { it.hasWindowFocus() } && playing(session) }
        until("service gone") { "isForeground=true" !in device.executeShellCommand(services) }
        SystemClock.sleep(2_000)
        assertEquals("no second connection", 1, office.offers.size)
    }

    @Test fun sessionsPauseInTheBackgroundLimitAndReconnect() {
        val session = open(office)
        ui { KeepAliveService.onExpire!!() }
        until("reconnected") { office.offers.size == 2 || ui { it.showSessions(); false } }
        until("picture") { playing(session) }
        assertTrue(ui { it.findViewById<android.view.View>(R.id.sessionScreen).isVisible })
    }

    private companion object {
        /** Tells the computer what the page sees and decides; changes nothing. After lane/web's second-offer trace. */
        const val TRACE = """(() => {
  const { fetch } = window;
  const note = (...what) => { fetch('/api/trace?' + encodeURIComponent([Math.round(performance.now()), document.visibilityState, ...what].join(' '))).catch(() => {}); };
  note('trace');
  document.addEventListener('visibilitychange', () => note('visibility'), true);
  addEventListener('pagehide', () => note('pagehide'), true);
  for (const type of ['pointerdown', 'pointerup', 'pointercancel', 'wheel', 'contextmenu']) addEventListener(type, (e) => note(type, e.button, e.buttons, Math.round(e.clientX), Math.round(e.clientY), e.target.id || e.target.tagName), true);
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
