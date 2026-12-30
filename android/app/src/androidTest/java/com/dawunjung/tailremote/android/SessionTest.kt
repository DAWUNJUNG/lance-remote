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
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SessionTest {
    private val instrumentation = InstrumentationRegistry.getInstrumentation()
    private val device = UiDevice.getInstance(instrumentation)
    private val shots = File(instrumentation.targetContext.getExternalFilesDir(null), "shots").apply { mkdirs() }
    private lateinit var office: FakeHost
    private lateinit var shop: FakeHost
    private lateinit var scenario: ActivityScenario<MainActivity>

    @Before fun start() {
        // The screens under test are the Korean ones, whatever the device speaks.
        device.executeShellCommand("cmd locale set-app-locales ${instrumentation.targetContext.packageName} --locales ko-KR")
        device.executeShellCommand("settings put secure show_ime_with_hard_keyboard 1")
        Settings.init(instrumentation.targetContext)
        Settings.hosts = emptyList()
        Settings.lastUpdateCheck = System.currentTimeMillis()
        Settings.keymap = "raw"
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

    private fun until(what: String, seconds: Int = 20, condition: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + seconds * 1000
        while (!condition()) {
            if (SystemClock.elapsedRealtime() > end) {
                shot("failed")
                throw AssertionError("timed out waiting for: $what")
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
        return session
    }

    private fun hardware(action: Int, keyCode: Int, scanCode: Int, meta: Int = 0) = ui {
        val now = SystemClock.uptimeMillis()
        it.dispatchKeyEvent(KeyEvent(now, now, action, keyCode, 0, meta, 7, scanCode, KeyEvent.FLAG_FROM_SYSTEM, InputDevice.SOURCE_KEYBOARD))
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
            device.findObject(By.textContains("모니터 2개")).click()
            device.wait(Until.findObject(By.text("모니터 모두 열기")), 5000).click()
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
        until("keys at the computer: ${office.keys}") { office.keys.size >= 6 }
        assertEquals(listOf("+MetaLeft", "+KeyE", "-KeyE", "-MetaLeft", "+Lang1", "-Lang1"), office.keys)
        assertEquals(emptyList<String>(), shop.keys)

        office.keys.clear()
        ui { it.findViewById<KeyRow>(R.id.keyRow).onKeys(listOf("ControlLeft", "ShiftLeft", "F5")) }
        until("key row") { office.keys.size >= 6 }
        assertEquals(listOf("+ControlLeft", "+ShiftLeft", "+F5", "-F5", "-ShiftLeft", "-ControlLeft"), office.keys)
        ui { it.findViewById<KeyRow>(R.id.keyRow).onKeys(listOf("ControlLeft", "AltLeft", "Delete")) }
        until("Ctrl+Alt+Del") { "sas" in office.messages }

        // The row is labelled like the computer's keyboard: on a Mac its ⌘ is ⌘, whatever the key mode.
        // Real keys follow the mode: Ctrl+C of a PC keyboard copies on the Mac.
        val mac = ui { activity -> activity.open(Settings.hosts.first { it.address == shop.address }, "1"); activity.current!! }
        ui { Settings.keymap = "smart"; mac.applySettings() }
        until("viewer takes keys") { ui { mac.takesKeys } }
        ui { it.findViewById<KeyRow>(R.id.keyRow).onKeys(listOf("MetaLeft", "ArrowLeft")) }
        until("row on the Mac: ${shop.keys}") { shop.keys.size >= 4 }
        assertEquals(listOf("+MetaLeft", "+ArrowLeft", "-ArrowLeft", "-MetaLeft"), shop.keys)
        shop.keys.clear()
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_CTRL_LEFT, 29, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        hardware(KeyEvent.ACTION_UP, KeyEvent.KEYCODE_CTRL_LEFT, 29)
        until("Ctrl+C on the Mac: ${shop.keys}") { shop.keys.size >= 4 }
        assertEquals(listOf("+MetaLeft", "+KeyC", "-KeyC", "-MetaLeft"), shop.keys)
        shop.keys.clear()
        ui { activity -> activity.open(Settings.hosts.first { it.address == office.address }, "1") }

        // A tile that loses the focus lets go of what is held.
        office.keys.clear()
        hardware(KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_SHIFT_LEFT, 42, KeyEvent.META_SHIFT_ON)
        ui { activity -> activity.open(Settings.hosts.first { it.address == shop.address }, "1") }
        until("release") { "-ShiftLeft" in office.keys }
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
        until("text at the computer: ${office.texts}") { office.texts.joinToString("") == "한글" }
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
        repeat(3) { event(2, 2, 0, 10) }
        for (button in listOf(left, right, middle)) for (value in listOf(1, 0)) event(2, 1, button, value)
        event(2, 2, 8, -1)
        lines += """{"id":2,"command":"delay","duration":500}"""
        val script = File(shots, "input.json").apply { writeText(lines.joinToString("\n", postfix = "\n")) }
        this.device.executeShellCommand("uinput ${script.path}")
        script.delete()

        until("keys: ${office.keys}") { office.keys.size >= 8 }
        assertEquals(listOf("+KeyA", "-KeyA", "+ControlLeft", "+KeyC", "-KeyC", "-ControlLeft", "+Lang1", "-Lang1"), office.keys)
        until("buttons: ${office.clicks}") { office.clicks.size >= 6 && office.wheel > 0 }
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
        assertTrue(Updater.isSameApp(context, File(context.applicationInfo.sourceDir)))
        assertFalse(Updater.isSameApp(context, File(instrumentation.context.applicationInfo.sourceDir)))
        assertFalse(Updater.isSameApp(context, File(context.packageManager.getApplicationInfo("com.android.settings", 0).sourceDir)))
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

}
