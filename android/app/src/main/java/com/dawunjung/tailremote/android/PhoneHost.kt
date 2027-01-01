package com.dawunjung.tailremote.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.app.KeyguardManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.res.Resources
import android.graphics.Path
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.media.projection.MediaProjection
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.provider.Settings.Global
import android.util.Log
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import android.view.accessibility.AccessibilityWindowInfo
import androidx.annotation.RequiresApi
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.net.Inet6Address
import java.net.InetAddress
import java.net.NetworkInterface
import java.nio.ByteBuffer
import java.util.UUID
import kotlin.concurrent.thread
import org.json.JSONArray
import org.json.JSONObject

/**
 * This phone as the computer: seen and used from another device. An accessibility service, because only those may
 * touch the screen and see the lock screen. It runs only while the switch in the app is on, listens only on
 * this phone's Tailscale addresses and lets in only who has the access code; see SECURITY.md.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
class PhoneHost : AccessibilityService() {
    private val main = Handler(Looper.getMainLooper())
    private val keyguard by lazy { getSystemService(KeyguardManager::class.java) }
    private val power by lazy { getSystemService(PowerManager::class.java) }
    private val notifications by lazy { getSystemService(NotificationManager::class.java) }
    private val gestures = PhoneGestures(this)
    private val keys = PhoneKeys(this, lock = ::lockScreen, wake = ::wake) { korean -> tell { put("korean", korean) } }
    private val access = PhoneAccess({ Settings.phoneCode })
    private val asks = PhoneAsk { main.post { if (running) askChanged() } }
    private lateinit var picture: PhonePicture
    private lateinit var server: PhoneServer
    private lateinit var networks: Networks
    private lateinit var awake: PowerManager.WakeLock
    private var running = false
    @Volatile private var addresses: List<InetAddress> = emptyList()
    @Volatile private var name: String? = null
    @Volatile private var viewer: Viewer? = null
    private var sharing = false
    private var told = ""
    private var failures = 0
    private var litAt = 0L
    /** Ended by the person at the phone: who reconnects by itself stays out until somebody asks for it. */
    private var held = false
    private var lastViewer = ""
    private var unlocking = false
    private var unlockedFromAfar = false

    /** Where a viewer finds this phone, best first. Only while this app and no other answers there. */
    val link: String? get() = addresses.firstOrNull()?.let { name ?: literal(it) }?.let { "http://$it:${HostAddress.PHONE_PORT}/T/${Settings.phoneCode}" }
    val isTaken: Boolean get() = addresses.isEmpty() && server.taken
    val viewerAddress: String? get() = viewer?.takeIf { it.connected }?.from

    private inner class Viewer(val from: String, maxBitrate: Int) : Rtc.Listener, PhonePicture.Sink {
        val id = UUID.randomUUID().toString()
        val rtc = Rtc(maxBitrate, tailscaleOnly = BuildConfig.PHONE_DOOR.isEmpty(), this)
        @Volatile var connected = false
        private var seen = 0L
        private val silence = Runnable { if (!connected) end(this) }

        init { main.postDelayed(silence, 30_000) }

        override fun onConnected() {
            connected = true
            main.post { changed(); picture.keyframe() }
        }
        override fun onDisconnected() { main.post { end(this) } }
        override fun onSilent() { main.post { if (viewer === this) gestures.release() } }
        override fun onKeyframeWanted() = picture.keyframe()
        override fun onBitrate(bps: Int) = picture.setBitrate(bps)
        override fun onInputOpen() {
            // There is no mouse pointer in the picture.
            main.post { rtc.sendBinary(byteArrayOf(0x10, 0)); told = ""; look() }
        }
        override fun onInput(data: ByteArray) { main.post { if (viewer === this) runCatching { input(data) }.onFailure { Log.w(TAG, "input ${it.javaClass.simpleName}") } } }
        override fun frame(buffer: ByteBuffer, offset: Int, size: Int, ptsUs: Long, key: Boolean) { if (connected) rtc.sendVideo(buffer, offset, size, ptsUs, key) }

        /** Packets may overtake each other on the way; a pointer never goes back. */
        fun isNews(sequence: Long): Boolean {
            if (sequence != 0L && seen != 0L && (sequence - seen).toInt() <= 0) return false
            seen = sequence
            return true
        }

        fun note(sequence: Long) { seen = sequence }

        fun close(words: String?) {
            main.removeCallbacks(silence)
            val told = words != null && rtc.sendText(words)
            // Waits for the engine's thread, which may be waiting for the main one.
            thread(name = "phone-close") { if (told) Thread.sleep(1500); rtc.close() }
        }
    }

    override fun onServiceConnected() {
        // Allowed in the system's settings but not in the app: nothing of this runs.
        if (!Settings.phoneHost || Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return disableSelf()
        if (Settings.phoneCode.isEmpty()) Settings.phoneCode = PhoneAccess.newCode()
        running = true
        instance = this
        @Suppress("DEPRECATION") // The only way for a service to light the screen.
        awake = power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP or PowerManager.ON_AFTER_RELEASE, "$packageName:viewer").apply { setReferenceCounted(false) }
        picture = PhonePicture(this, ::screen) { now -> main.post { sharing = now; if (!now) PhoneCast.stop(this); changed() } }
        server = PhoneServer(access, asks, ::tailnetName, { PhoneAccess.mayTalk(it, BuildConfig.PHONE_DOOR) }, { NetworkInterface.getByInetAddress(it) != null }, ::file, ::api, ::device, ::listenSoon)
        networks = Networks(this, ::listen).also { it.start() }
        listen()
        getSystemService(DisplayManager::class.java).registerDisplayListener(turned, main)
        ContextCompat.registerReceiver(this, buttons, IntentFilter().apply { addAction(STOP); addAction(AGAIN); addAction(ALLOW); addAction(REFUSE) }, ContextCompat.RECEIVER_NOT_EXPORTED)
        notifications.createNotificationChannel(NotificationChannel(CHANNEL, getString(R.string.phone_host), NotificationManager.IMPORTANCE_LOW))
        notifications.createNotificationChannel(NotificationChannel(ASK_CHANNEL, getString(R.string.phone_ask_channel), NotificationManager.IMPORTANCE_HIGH))
        changed()
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        if (event?.eventType == AccessibilityEvent.TYPE_VIEW_FOCUSED || event?.eventType == AccessibilityEvent.TYPE_VIEW_CLICKED) keys.settle()
    }

    override fun onInterrupt() {}

    override fun onDestroy() {
        if (running) {
            running = false
            instance = null
            endViewer()
            networks.stop()
            main.removeCallbacks(listenAgain)
            main.removeCallbacks(relock)
            // Now, or a service that starts right again finds the port taken.
            server.close()
            picture.release()
            PhoneCast.stop(this)
            getSystemService(DisplayManager::class.java).unregisterDisplayListener(turned)
            unregisterReceiver(buttons)
            notifications.cancel(NOTIFICATION)
            main.removeCallbacks(askAgain)
            notifications.cancel(ASK_NOTIFICATION)
            onChange?.invoke()
        }
        super.onDestroy()
    }

    /** Off means off: the permission goes back too. */
    fun turnOff() {
        Settings.phoneHost = false
        endViewer()
        disableSelf()
    }

    fun newCode() {
        Settings.phoneCode = PhoneAccess.newCode()
        asks.clear()
        endViewer()
        changed()
    }

    /** By the person at the phone. */
    fun endViewer() {
        held = viewer != null
        viewer?.let { end(it, here = true) }
    }

    private val buttons = object : BroadcastReceiver() {
        // AGAIN: swiped away, which Android allows; it has to stay as long as the phone can be controlled.
        override fun onReceive(context: Context, intent: Intent) = when (intent.action) {
            STOP -> turnOff()
            ALLOW, REFUSE -> answer(intent.getStringExtra(ASK_ID).orEmpty(), intent.action == ALLOW)
            else -> if (running) changed() else Unit
        }
    }

    private val turned = object : DisplayManager.DisplayListener {
        private var before = Rect()
        override fun onDisplayAdded(id: Int) {}
        override fun onDisplayRemoved(id: Int) {}
        override fun onDisplayChanged(id: Int) {
            val now = screen()
            if (id != Display.DEFAULT_DISPLAY || now == before) return
            before = now
            gestures.release()
            picture.screenChanged()
            viewer?.rtc?.sendText("display-configuration-changed")
        }
    }

    // ---- Network ----

    private val listenAgain = Runnable { if (running) listen() }
    private fun listenSoon() {
        main.removeCallbacks(listenAgain)
        main.postDelayed(listenAgain, 5_000)
    }

    private fun listen() {
        thread(name = "phone-listen") {
            var own = emptyList<InetAddress>()
            val bound = synchronized(server) {
                if (!running) return@thread
                // Tailscale's own network only: some mobile carriers hand out addresses of the same range.
                val connectivity = getSystemService(ConnectivityManager::class.java)
                @Suppress("DEPRECATION")
                own = connectivity.allNetworks.filter { connectivity.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
                    .flatMap { connectivity.getLinkProperties(it)?.linkAddresses.orEmpty() }.map { it.address }
                val door = BuildConfig.PHONE_DOOR.takeIf { it.isNotEmpty() }?.let { listOf(InetAddress.getByName(it)) }.orEmpty()
                own = own.filter(Tailscale::isTailscale)
                addresses = server.listen(own + door, HostAddress.PHONE_PORT).sortedBy { it is Inet6Address }
                if (addresses.size < own.size + door.size) listenSoon()
                // Twice, so not just for a moment. Whoever has the port may have been shown the code.
                failures = if (server.taken) failures + 1 else 0
                if (failures == 2) main.post { if (running) newCode() }
                addresses
            }
            main.post { if (running) changed() }
            // Asks the network, which may take long: not under the lock.
            val found = own.firstNotNullOfOrNull { address -> address.canonicalHostName.trimEnd('.').lowercase().takeIf { it.endsWith(".ts.net") } }
            main.post { if (running && addresses == bound) { name = found; changed() } }
        }
    }

    private fun literal(address: InetAddress) = address.hostAddress.orEmpty().substringBefore('%').let { if (address is Inet6Address) "[$it]" else it }

    /** Not what a device says about itself: the name its address has in the tailnet. */
    private fun tailnetName(address: String) = runCatching { InetAddress.getByName(address).canonicalHostName }.getOrNull()
        ?.takeIf { it.trimEnd('.').endsWith(".ts.net", ignoreCase = true) }?.substringBefore('.') ?: address.substringBefore('%')

    private fun file(path: String): ByteArray? = runCatching { assets.open("web/$path").use { it.readBytes() } }.getOrNull()

    private fun phoneName() = Global.getString(contentResolver, Global.DEVICE_NAME)?.ifBlank { null } ?: Build.MODEL

    private fun device() = JSONObject().put("service", "tailremote").put("name", phoneName()).put("platform", "android").put("deviceType", "phone").toString()

    private fun api(request: PhoneServer.Request): PhoneServer.Response {
        val parts = request.path.removePrefix("/api/").split('/')
        val body by lazy { runCatching { JSONObject(request.body.toString(Charsets.UTF_8)) }.getOrDefault(JSONObject()) }
        return when {
            request.method == "GET" && parts == listOf("status") -> PhoneServer.Response(200, status().toString())
            request.method == "POST" && parts == listOf("offer") -> offer(body, request)
            request.method == "POST" && parts == listOf("clipboard") -> clipboard(body)
            parts.size in 2..3 && parts[0] == "sessions" -> {
                // Said after the line was closed: it left, or is about to connect anew.
                if (request.method == "DELETE" && synchronized(this) { (viewer == null && parts[1] == lastViewer).also { if (it) picture.stop(LEFT) } }) return PhoneServer.Response(200, "{}")
                val own = viewer?.takeIf { it.id == parts[1] } ?: return PhoneServer.error(404, "Session not found")
                when (request.method + " " + parts.getOrElse(2) { "" }) {
                    "DELETE " -> main.post { end(own, LEFT) }
                    "POST stream", "POST display" -> picture.adjust(fps(body), side(body, "maxWidth"), side(body, "maxHeight"))
                    "GET stats" -> return PhoneServer.Response(200, session(own).toString())
                    else -> return PhoneServer.error(404, "Not available on this phone.")
                }
                PhoneServer.Response(200, "{}")
            }
            else -> PhoneServer.error(404, "Not available on this phone.")
        }
    }

    private fun fps(body: JSONObject) = if (body.optInt("fps", 60) < 60) 30 else 60

    private fun side(body: JSONObject, name: String) = body.optInt(name).takeIf { it > 0 }?.coerceIn(160, MAX_SIDE)

    private fun status(): JSONObject {
        val screen = screen()
        return JSONObject().put("name", phoneName()).put("platform", "android").put("deviceType", "phone").put("language", resources.configuration.locales[0].toLanguageTag())
            .put("screenRecording", true).put("accessibility", true).put("codecs", JSONArray(listOf("H264")))
            .put("displays", JSONArray().put(JSONObject().put("id", "1").put("name", "").put("width", screen.width()).put("height", screen.height())
                .put("pixelWidth", screen.width()).put("pixelHeight", screen.height()).put("refreshRate", 60).put("primary", true).put("isVirtual", false)))
            .put("connections", if (viewer == null) 0 else 1)
            // The page streams only from an unlocked host. Here the lock screen can be seen and used: look() tells about it.
            .put("sessionLocked", false).put("remoteUnlock", false).put("canUnlock", false)
            .put("sessions", JSONArray().apply { viewer?.let { put(session(it)) } })
    }

    private fun session(viewer: Viewer) = JSONObject().put("id", viewer.id).put("clientIp", viewer.from).put("connectionState", if (viewer.connected) "connected" else "connecting")
        .put("encoder", "MediaCodec").put("capture", if (sharing) "MediaProjection" else "Screenshots")

    private fun offer(body: JSONObject, request: PhoneServer.Request): PhoneServer.Response {
        if (!canTell(this)) return PhoneServer.error(403, "Notifications are off on the phone.", code = "phone-silent")
        val sdp = body.optString("sdp")
        if (sdp.isEmpty() || sdp.length > 100_000) return PhoneServer.error(400, "Missing SDP offer.")
        val most = body.optInt("maxBitrateMbps", 50).coerceIn(1, 50) * 1_000_000
        val next = synchronized(this) {
            if (!running) return PhoneServer.error(503, "Switched off.")
            // A new code may have been made since this was let in.
            if (!access.fits(request.cookie.orEmpty())) return PhoneServer.error(401, "Authentication required.", auth = true)
            if (held && body.optBoolean("again")) return PhoneServer.error(409, "Ended on the phone.", code = "session-ended")
            val made = Viewer(request.from, most)
            held = false
            // One at a time, and the last who comes is meant, as when somebody takes the phone into their hand.
            val before = viewer
            viewer = made
            main.post { before?.close("session-replaced"); gestures.release() }
            made
        }
        val answer = next.rtc.answer(sdp, if (BuildConfig.PHONE_DOOR.isNotEmpty()) listOf("127.0.0.1") else addresses.map { it.hostAddress.orEmpty().substringBefore('%') })
        if (answer == null) {
            main.post { end(next) }
            return PhoneServer.error(400, "The viewer's offer was not understood. It has to take H.264 video.")
        }
        synchronized(this) {
            if (viewer !== next) return PhoneServer.error(409, "Another viewer came.")
            picture.start(next, fps(body), side(body, "maxWidth") ?: MAX_SIDE, side(body, "maxHeight") ?: MAX_SIDE)
        }
        main.post { wake() }
        return PhoneServer.Response(200, JSONObject().put("sessionID", next.id).put("sdp", answer).toString())
    }

    private fun clipboard(body: JSONObject): PhoneServer.Response {
        val text = body.optString("text")
        if (text.isEmpty()) return PhoneServer.error(400, "Only text can be sent to this phone.")
        // Android passes on about half a megabyte at most, and throws above that.
        if (text.length > 200_000) return PhoneServer.error(413, "Too much text for this phone.")
        main.post { runCatching { getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("", text)) } }
        return PhoneServer.Response(200, "{}")
    }

    private fun end(one: Viewer, keepSharing: Long = BROKE, here: Boolean = false) {
        synchronized(this) {
            if (viewer !== one) return
            viewer = null
            lastViewer = one.id
            picture.stop(if (here) 0 else keepSharing)
        }
        one.close(if (here) "session-ended" else null)
        gestures.release()
        main.removeCallbacks(watch)
        if (awake.isHeld) awake.release()
        // Unlocked from afar, so nobody may be there to lock it again. "Disconnect" can be pressed from afar too.
        if (unlocking || unlockedFromAfar) { if (here) relock.run() else main.postDelayed(relock, RELOCK) }
        if (running) changed()
    }

    // ---- Input ----

    private fun input(data: ByteArray) {
        val view = ByteBuffer.wrap(data).order(java.nio.ByteOrder.LITTLE_ENDIAN)
        val own = viewer ?: return
        if (data.isNotEmpty() && data[0] in 1..8) stayLit()
        val screen = screen()
        fun across(at: Int) = (view.getShort(at).toInt() and 0xffff) / 65535f * (screen.width() - 1)
        fun below(at: Int) = (view.getShort(at).toInt() and 0xffff) / 65535f * (screen.height() - 1)
        fun sequence(at: Int) = view.getInt(at).toLong() and 0xffffffffL
        when (data.firstOrNull()?.toInt()) {
            1 -> if (data.size == 10 && own.isNews(sequence(6))) gestures.move(across(2), below(4))
            2, 3 -> if (data.size == 11) {
                own.note(sequence(7))
                val down = data[0].toInt() == 2
                when (data[2].toInt()) {
                    0 -> if (down) gestures.down(across(3), below(5)) else { gestures.move(across(3), below(5)); gestures.up() }
                    // The right button is a finger that stays a moment.
                    2 -> if (down) gestures.hold(across(3), below(5))
                    3 -> if (down) performGlobalAction(GLOBAL_ACTION_BACK)
                }
            }
            4 -> if (data.size == 15) {
                val dx = view.getFloat(7)
                val dy = view.getFloat(11)
                val there = data[2].toInt() and 2 != 0
                // The viewer counts in its own pixels; a wheel's notch is about a hundred of them.
                val grow = resources.displayMetrics.density
                if (dx.isFinite() && dy.isFinite()) gestures.scroll(if (there) across(3) else screen.width() / 2f, if (there) below(5) else screen.height() / 2f, dx * grow, dy * grow, screen.width().toFloat(), screen.height().toFloat())
            }
            5 -> if (data.size >= 5 && data.size >= 4 + (data[3].toInt() and 0xff)) {
                val code = String(data, 4, data[3].toInt() and 0xff)
                if (!padTakes(PAD[code] ?: code.takeIf { it.startsWith("Digit") || it.startsWith("Numpad") }?.takeLast(1))) keys.press(code, data[1].toInt())
            }
            7 -> if (data.size > 3) {
                val text = String(data, 3, minOf(data.size - 3, view.getShort(1).toInt() and 0xffff)).replace("\u0000", "")
                if (!padTakes(text)) keys.text(text)
            }
            8 -> if (data.size == 11) {
                val amount = view.getFloat(7)
                val there = data[2].toInt() and 1 != 0
                if (data[1].toInt() == 2) gestures.endPinch()
                else if (data[1].toInt() == 1 && amount.isFinite() && amount != 0f) {
                    gestures.pinch(if (there) across(3) else screen.width() / 2f, if (there) below(5) else screen.height() / 2f, (1 + amount).coerceIn(0.25f, 4f), screen.height().toFloat())
                }
            }
            else -> if (data.size in 7..600 && data[0] in 'a'.code..'z'.code) ask(String(data))
        }
    }

    /** What only a phone is asked for. The words behind a colon may be a secret: never logged, never kept. */
    private fun ask(words: String) {
        when {
            words == "request-keyframe" -> picture.keyframe()
            words == "phone:wake" -> wake()
            words == "phone:unlock" -> unlock()
            words == "phone:share" -> share()
            words == "phone:buttons" -> tellButtons()
            words.startsWith("phone:key ") -> pressPad(words.substring(10))
            words.startsWith("phone:password ") -> typePassword(words.substring(15))
        }
    }

    // ---- Lock screen ----

    private fun wake() {
        if (viewer == null) return
        litAt = SystemClock.uptimeMillis()
        awake.acquire(LIT)
        main.removeCallbacks(relock)
        main.removeCallbacks(watch)
        main.post(watch)
    }

    /** A hand on the phone keeps it lit, and so does one from afar. */
    private fun stayLit() {
        val now = SystemClock.uptimeMillis()
        if (now - litAt < 10_000 || !power.isInteractive) return
        litAt = now
        awake.acquire(LIT)
    }

    private val relock = Runnable {
        if (viewer != null) return@Runnable
        unlocking = false
        unlockedFromAfar = false
        if (!keyguard.isKeyguardLocked) performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
    }

    private fun lockScreen() {
        if (awake.isHeld) awake.release()
        performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
    }

    /** Brings up the lock screen's own way in: the pad, or the phone itself when it has no code. */
    private fun unlock() {
        wake()
        unlocking = keyguard.isKeyguardLocked
        val screen = screen()
        val path = Path().apply { moveTo(screen.width() * 0.5f, screen.height() * 0.8f); lineTo(screen.width() * 0.5f, screen.height() * 0.2f) }
        dispatchGesture(GestureDescription.Builder().addStroke(GestureDescription.StrokeDescription(path, 0, 250)).build(), null, null)
    }

    /** A keyboard's digits go to the pad while that is up. */
    private fun padTakes(key: String?): Boolean {
        if (key == null || key !in PAD.values && key.singleOrNull()?.isDigit() != true) return false
        if (!keyguard.isKeyguardLocked || PhoneNodes.key(lockWindows(), "0", WORDS) == null) return false
        pressPad(key)
        return true
    }

    private fun pressPad(key: String) {
        if (!keyguard.isKeyguardLocked) return
        unlocking = true
        val pressed = PhoneNodes.key(lockWindows(), key, WORDS)?.click() == true
        // Which digit it was goes nowhere.
        tell { put("pressed", if (!pressed) false else if (key.length == 1) "digit" else key) }
    }

    private fun typePassword(password: String) {
        if (!keyguard.isKeyguardLocked) return
        unlocking = true
        val field = PhoneNodes.passwordField(lockWindows()) as? Live
        val typed = field?.node?.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, Bundle().apply { putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, password) }) == true &&
            field.node.performAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_IME_ENTER.id)
        tell { put("pressed", typed) }
    }

    /** Only the system's own windows: an app in front of the lock screen could show a pad of its own. */
    private fun lockWindows(): List<PhoneNode> = windows.filter { it.type == AccessibilityWindowInfo.TYPE_SYSTEM }.mapNotNull { it.root }.filter { it.packageName == SYSTEM_UI }.map(::Live)

    private class Live(val node: AccessibilityNodeInfo) : PhoneNode {
        override val packageName get() = node.packageName?.toString().orEmpty()
        override val id get() = node.viewIdResourceName.orEmpty()
        override val text get() = node.text?.toString().orEmpty()
        override val description get() = node.contentDescription?.toString().orEmpty()
        override val isPassword get() = node.isPassword
        override val isEditable get() = node.isEditable
        override val isClickable get() = node.isClickable
        override val place get() = if (node.isVisibleToUser) Rect().also(node::getBoundsInScreen).takeUnless { it.isEmpty }?.let { intArrayOf(it.left, it.top, it.right, it.bottom) } else null
        override val children get() = (0 until node.childCount).asSequence().mapNotNull(node::getChild).map(::Live)
        override fun click() = node.performAction(AccessibilityNodeInfo.ACTION_CLICK)
    }

    // ---- What the viewer and the person at the phone are told ----

    /** ponytail: looks twice a second while somebody is connected; no event tells about all of this on every phone. */
    private val watch = object : Runnable {
        override fun run() {
            if (viewer == null) return
            if (!canTell(this@PhoneHost)) return endViewer()
            look()
            main.postDelayed(this, 500)
        }
    }

    private fun look() {
        val locked = keyguard.isKeyguardLocked
        val lit = power.isInteractive
        if (locked) unlockedFromAfar = false
        else if (unlocking) { unlocking = false; unlockedFromAfar = true }
        val state = JSONObject().put("locked", locked).put("lit", lit).put("sharing", sharing)
        if (locked && lit) {
            val roots = lockWindows()
            state.put("lock", PhoneNodes.lock(roots).name.lowercase()).put("note", PhoneNodes.message(roots))
        } else if (locked) state.put("secure", keyguard.isDeviceSecure)
        // For a moment every window that opens has nothing in it.
        handOnly = if (Build.VERSION.SDK_INT >= 36 && lit && !locked && handOnly()) handOnly + 1 else 0
        if (handOnly >= 3) state.put("hand", true)
        val words = "phone:$state"
        if (words != told && viewer?.rtc?.sendText(words) == true) told = words
    }

    private var handOnly = 0
    private fun handOnly() = windows.firstOrNull { it.isActive && it.type == AccessibilityWindowInfo.TYPE_APPLICATION }?.let { PhoneNodes.handOnly(it.root?.let(::Live)) } == true

    /** Asked for by a viewer whose picture is black. */
    private fun tellButtons() {
        if (keyguard.isKeyguardLocked) return
        val screen = screen()
        val roots = windows.filter { it.type == AccessibilityWindowInfo.TYPE_APPLICATION || it.type == AccessibilityWindowInfo.TYPE_INPUT_METHOD }.mapNotNull { it.root }.map(::Live)
        val all = JSONArray()
        for (button in PhoneNodes.buttons(roots)) {
            val (left, top, right, bottom) = button.place
            fun part(at: Int, of: Int) = Math.round(at.coerceIn(0, of) * 10_000.0 / of)
            all.put(JSONArray().put(button.text).put(part(left, screen.width())).put(part(top, screen.height())).put(part(right, screen.width())).put(part(bottom, screen.height())))
        }
        tell { put("buttons", all) }
    }

    private fun tell(change: JSONObject.() -> Unit) { viewer?.rtc?.sendText("phone:" + JSONObject().apply(change)) }

    // ---- The smooth picture ----

    /**
     * One press of the remote person stands for both: bringing up Android's question and agreeing to it. Without
     * that press nothing here ever agrees to anything.
     */
    private fun share() {
        if (sharing || keyguard.isKeyguardLocked) return
        PhoneShare.ask(this)
        main.removeCallbacks(agree)
        agreeUntil = SystemClock.uptimeMillis() + 8_000
        main.postDelayed(agree, 200)
    }

    private var agreeUntil = 0L
    private val agree = object : Runnable {
        override fun run() {
            if (viewer == null || sharing) return
            // Only there: other parts of the system have dialogs about this app too, such as the one that removes it.
            val question = windows.mapNotNull { it.root }.filter { it.packageName == SYSTEM_UI }.map(::Live)
            if (PhoneNodes.consent(question, getString(R.string.app_name))?.click() == true) return
            // The picture shows the question, so the person can still tap its button.
            if (SystemClock.uptimeMillis() > agreeUntil) return tell { put("byHand", true) }
            main.postDelayed(this, 200)
        }
    }

    fun share(projection: MediaProjection) = picture.share(projection)

    fun changed() {
        val texts = ContextCompat.getContextForLanguage(this)
        fun send(action: String) = PendingIntent.getBroadcast(this, 0, Intent(action).setPackage(packageName), PendingIntent.FLAG_IMMUTABLE)
        val from = viewerAddress
        notifications.notify(NOTIFICATION, NotificationCompat.Builder(this, CHANNEL).setSmallIcon(R.drawable.ic_computer)
            .setContentTitle(texts.getString(R.string.phone_on))
            .setContentText(if (from == null) texts.getString(R.string.phone_nobody) else texts.getString(R.string.phone_viewer, from))
            .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, PhoneActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            .setDeleteIntent(send(AGAIN)).setOngoing(true).setOnlyAlertOnce(true)
            .addAction(0, texts.getString(R.string.phone_stop), send(STOP)).build())
        onChange?.invoke()
    }

    /** Who asks to be let in, and has no answer yet. */
    val asking: PhoneAsk.Ask? get() = asks.open

    fun answer(id: String, yes: Boolean) = asks.answer(id, yes)

    private var toldAsk: String? = null
    private val askAgain = Runnable { if (running) askChanged() }

    private fun askChanged() {
        val ask = asking
        main.removeCallbacks(askAgain)
        if (ask != null) main.postDelayed(askAgain, 3_000) // gone when nobody waits any more
        if (ask?.id == toldAsk) return
        toldAsk = ask?.id
        if (ask == null) notifications.cancel(ASK_NOTIFICATION) else {
            val texts = ContextCompat.getContextForLanguage(this)
            // A request code of its own: a button never answers a later question than the one it was shown with.
            fun button(words: Int, action: String) = NotificationCompat.Action.Builder(0, texts.getString(words),
                PendingIntent.getBroadcast(this, ask.id.hashCode(), Intent(action).setPackage(packageName).putExtra(ASK_ID, ask.id), PendingIntent.FLAG_IMMUTABLE))
            notifications.notify(ASK_NOTIFICATION, NotificationCompat.Builder(this, ASK_CHANNEL).setSmallIcon(R.drawable.ic_computer)
                .setContentTitle(texts.getString(R.string.phone_ask, ask.name))
                .setContentText(texts.getString(R.string.phone_ask_body, ask.number))
                .setStyle(NotificationCompat.BigTextStyle().bigText(texts.getString(R.string.phone_ask_body, ask.number)))
                .setContentIntent(PendingIntent.getActivity(this, 0, Intent(this, PhoneActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
                .setPriority(NotificationCompat.PRIORITY_HIGH).setOnlyAlertOnce(true)
                // On the lock screen it takes the person's own unlocking first.
                .addAction(button(R.string.phone_ask_yes, ALLOW).setAuthenticationRequired(true).build())
                .addAction(button(R.string.phone_ask_no, REFUSE).build()).build())
        }
        onChange?.invoke()
    }

    private fun screen(): Rect {
        val size = android.graphics.Point()
        @Suppress("DEPRECATION") // The window metrics of a service keep the shape it started with.
        getSystemService(DisplayManager::class.java).getDisplay(Display.DEFAULT_DISPLAY).getRealSize(size)
        return Rect(0, 0, size.x, size.y)
    }

    companion object {
        private const val TAG = "PhoneHost"
        private const val CHANNEL = "phone-host"
        private const val NOTIFICATION = 2
        private const val ASK_CHANNEL = "phone-ask"
        private const val ASK_NOTIFICATION = 3
        private const val ASK_ID = "ask"
        private const val ALLOW = "com.dawunjung.tailremote.android.PHONE_ALLOW"
        private const val REFUSE = "com.dawunjung.tailremote.android.PHONE_REFUSE"
        private const val STOP = "com.dawunjung.tailremote.android.PHONE_STOP"
        private const val AGAIN = "com.dawunjung.tailremote.android.PHONE_AGAIN"
        private const val MAX_SIDE = 4096
        private const val LIT = 60_000L // and then the phone's own time
        private const val RELOCK = 30_000L
        // How long the permission for the smooth picture outlives a viewer.
        private const val BROKE = 60_000L
        private const val LEFT = 5_000L // a viewer that connects anew says goodbye too
        private const val SYSTEM_UI = "com.android.systemui"
        private val PAD = mapOf("Enter" to "enter", "NumpadEnter" to "enter", "Backspace" to "delete")

        private val WORDS by lazy {
            fun system(name: String) = Resources.getSystem().run { getIdentifier(name, "string", "android").takeIf { it != 0 }?.let(::getString).orEmpty() }
            PhoneNodes.Words(system("keyboardview_keycode_enter"), system("keyboardview_keycode_delete"))
        }

        /** Whether the person at the phone can see that it is on and who is connected. Without that nobody is let in. */
        fun canTell(context: Context) = context.getSystemService(NotificationManager::class.java).run { areNotificationsEnabled() && getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE }

        /** Set while it runs. */
        var instance: PhoneHost? = null
            private set

        /** For the screen that shows the state; main thread. */
        var onChange: (() -> Unit)? = null
    }
}
