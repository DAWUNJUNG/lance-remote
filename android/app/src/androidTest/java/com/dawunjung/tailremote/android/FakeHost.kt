package com.dawunjung.tailremote.android

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.test.platform.app.InstrumentationRegistry
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.security.KeyStore
import java.util.concurrent.CopyOnWriteArrayList
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.locks.ReentrantReadWriteLock
import javax.net.ssl.KeyManagerFactory
import javax.net.ssl.SSLContext
import kotlin.concurrent.read
import kotlin.concurrent.write
import mockwebserver3.Dispatcher
import mockwebserver3.MockResponse
import mockwebserver3.MockWebServer
import mockwebserver3.RecordedRequest
import org.json.JSONArray
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.webrtc.DataChannel
import org.webrtc.DefaultVideoDecoderFactory
import org.webrtc.EglBase
import org.webrtc.IceCandidate
import org.webrtc.JavaI420Buffer
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.SoftwareVideoEncoderFactory
import org.webrtc.VideoFrame

/**
 * A computer that is not there: https on localhost with the host API the viewer needs, a real WebRTC peer
 * that streams a drawn desktop, and a record of everything typed and clicked on it.
 */
class FakeHost(private val name: String, private val platform: String, private val monitors: Int = 1, private val sound: Boolean = false, port: Int = 0, private val color: Int = Color.rgb(28, 78, 120)) {
    val keys = CopyOnWriteArrayList<String>()
    val texts = CopyOnWriteArrayList<String>()
    val messages = CopyOnWriteArrayList<String>()
    val clicks = CopyOnWriteArrayList<String>()
    val offers = CopyOnWriteArrayList<String>()
    val uploads = CopyOnWriteArrayList<Pair<String, String>>()
    /** Asked for outside the API: a page or a script of the computer's own. */
    val pages = CopyOnWriteArrayList<String>()
    @Volatile var lastPointer = ""
    @Volatile var refusing = false
    @Volatile var letsIn = true
    val statusChecks = java.util.concurrent.atomic.AtomicInteger()
    @Volatile var wheel = 0

    /** Uploads wait here until it is opened. */
    @Volatile var uploadGate: CountDownLatch? = null

    private val server = MockWebServer()
    private val peers = CopyOnWriteArrayList<PeerConnection>()
    private val pictures = HashMap<String, JavaI420Buffer>()
    private val painter = Executors.newSingleThreadScheduledExecutor()

    /** A test can end while an offer is still being answered. Closing waits for it: an error on the server's thread ends the whole suite. */
    private val answering = ReentrantReadWriteLock()
    val address: HostAddress get() = HostAddress("localhost", server.port)

    init {
        factory // loads the native library that the pictures need
        for (display in 1..monitors) pictures["$display"] = picture("$display")
        val password = "fake-host".toCharArray()
        val store = KeyStore.getInstance("PKCS12").apply {
            InstrumentationRegistry.getInstrumentation().context.assets.open("fake-host.p12").use { load(it, password) }
        }
        val managers = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm()).apply { init(store, password) }.keyManagers
        server.useHttps(SSLContext.getInstance("TLS").apply { init(managers, null, null) }.socketFactory)
        server.dispatcher = object : Dispatcher() {
            // Without this a mistake in here looks to the page like a computer that hangs up, and to the reader like nothing.
            override fun dispatch(request: RecordedRequest): MockResponse = try {
                answer(request)
            } catch (mistake: Exception) {
                note("could not answer ${request.url.encodedPath}: $mistake")
                throw mistake
            }
        }
        server.start(port)
    }

    fun save() {
        Settings.hosts = Settings.hosts + SavedHost(address, name, platform)
    }

    fun close() {
        answering.write { painter.shutdownNow() }
        peers.forEach { it.close() }
        server.close()
    }

    /** The way to this computer is gone; it takes new connections unless [refuse] is set. */
    fun drop(refuse: Boolean = false) {
        refusing = refuse
        peers.forEach { it.close() }
        peers.clear()
    }

    /**
     * The page connected again only after a connection had really gone. A machine under heavy load can stop
     * for longer than WebRTC waits; connecting again is then right, and any other offer after [since] is a bug.
     */
    fun expectNoNeedlessOffer(since: Int = 1) {
        val mine = diary.map { it.drop(8) }.filter { it.startsWith("$name OFFER") || it.startsWith("$name ice") }
        for (number in since + 1..offers.size) assertTrue("offer $number came although connection ${number - 1} was fine",
            mine.takeWhile { it != "$name OFFER $number" }.any { it == "$name ice ${number - 1} DISCONNECTED" || it == "$name ice ${number - 1} FAILED" })
    }

    private fun note(what: String) = Companion.note("$name $what")

    private fun json(value: Any, code: Int = 200) = MockResponse.Builder().code(code).addHeader("Content-Type", "application/json").body(value.toString()).build()

    private fun answer(request: RecordedRequest): MockResponse {
        val path = request.url.encodedPath
        Log.i("FakeHost", "$name ${request.method} $path")
        if (!path.startsWith("/api/")) pages += path
        if (request.method != "GET" && request.headers["Origin"] != address.origin) return json(JSONObject().put("error", "Open this action from Lance Remote."), 403)
        return when {
            path == "/api/trace" -> json(JSONObject()).also { note("page ${request.url.query}") }
            refusing -> json(JSONObject().put("error", "busy"), 503).also { if (path == "/api/offer") note("refused an offer") }
            path == "/api/status" && !letsIn -> json(JSONObject().put("error", "This device is not allowed yet.").put("code", "device").put("authRequired", true), 401)
            path == "/api/status" -> json(status()).also { statusChecks.incrementAndGet() }
            path == "/api/device" -> json(JSONObject().put("service", "tailremote").put("name", name).put("platform", platform).put("viewing", false))
            path == "/api/peers" -> json(JSONArray())
            path == "/api/offer" -> answering.read { if (painter.isShutdown) json(JSONObject(), 503) else offer(JSONObject(request.body!!.utf8())) }
            path == "/api/files/upload" -> {
                uploadGate?.await(60, TimeUnit.SECONDS)
                uploads += java.net.URLDecoder.decode(request.headers["X-Filename"], "UTF-8") to request.body!!.utf8()
                json(JSONObject().put("name", "x"))
            }
            path == "/api/files/download" -> MockResponse.Builder().addHeader("Content-Type", "text/plain")
                .addHeader("Content-Disposition", "attachment; filename*=UTF-8''%EB%B3%B4%EA%B3%A0%EC%84%9C.txt").body("내용").build()
            // A hostile computer: a page and a worker where only data belongs. Each tells when it runs.
            path == "/api/page.html" -> MockResponse.Builder().addHeader("Content-Type", "text/html")
                .body("<script>fetch('/api/trace?ran=${request.url.query}&bridge=' + Boolean(top.trNative))</script>").build()
            path == "/api/worker.js" -> MockResponse.Builder().addHeader("Content-Type", "text/javascript").addHeader("Service-Worker-Allowed", "/")
                .body("fetch('/api/trace?ran=worker'); addEventListener('fetch', e => { if (e.request.mode === 'navigate') e.respondWith(fetch('/api/page.html?reload')) })").build()
            path.startsWith("/api/sessions/") || path == "/api/clipboard" -> json(JSONObject().put("ok", true))
            else -> json(JSONObject().put("error", "Endpoint not implemented"), 404)
        }
    }

    private fun status() = JSONObject().put("name", name).put("platform", platform).put("deviceId", name).put("url", address.origin)
        .put("screenRecording", true).put("accessibility", true).put("codecs", JSONArray(listOf("H264"))).put("connections", 0)
        .put("displays", JSONArray((1..monitors).map {
            JSONObject().put("id", "$it").put("name", "Display $it").put("width", WIDTH).put("height", HEIGHT)
                .put("pixelWidth", WIDTH).put("pixelHeight", HEIGHT).put("primary", it == 1).put("refreshRate", 60)
                // The second stands on the left and is a third as wide.
                .put("place", JSONArray(if (it == 2) listOf(-600, 0, 600, 1000) else listOf((it - 1) * 1800, 0, 1800, 1000)))
        }))

    private fun offer(request: JSONObject): MockResponse {
        val display = request.get("displayID").toString()
        offers += display
        val number = offers.size
        note("OFFER $number")
        val picture = pictures.getValue(display)
        val gathered = CountDownLatch(1)
        val config = PeerConnection.RTCConfiguration(emptyList()).apply { sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN }
        val peer = factory.createPeerConnection(config, object : PeerConnection.Observer {
            override fun onDataChannel(channel: DataChannel) = channel.registerObserver(object : DataChannel.Observer {
                override fun onBufferedAmountChange(amount: Long) = Unit
                override fun onStateChange() = Unit
                override fun onMessage(buffer: DataChannel.Buffer) = record(buffer.data, buffer.binary)
            })
            override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
                if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.countDown()
            }
            override fun onSignalingChange(state: PeerConnection.SignalingState) = Unit
            override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) = note("ice $number $state")
            override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
            override fun onIceCandidate(candidate: IceCandidate) = Unit
            override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) = Unit
            override fun onAddStream(stream: MediaStream) = Unit
            override fun onRemoveStream(stream: MediaStream) = Unit
            override fun onRenegotiationNeeded() = Unit
        })!!
        peers += peer
        val source = factory.createVideoSource(false)
        wait { peer.setRemoteDescription(it, SessionDescription(SessionDescription.Type.OFFER, request.getString("sdp"))) }
        peer.addTrack(factory.createVideoTrack("screen", source))
        if (sound) peer.addTrack(factory.createAudioTrack("sound", factory.createAudioSource(MediaConstraints())))
        wait { peer.createAnswer(object : SdpObserver by it {
            override fun onCreateSuccess(answer: SessionDescription) = peer.setLocalDescription(it, answer)
        }, MediaConstraints()) }
        gathered.await(5, TimeUnit.SECONDS)
        source.capturerObserver.onCapturerStarted(true)
        painter.scheduleWithFixedDelay({
            val frame = VideoFrame(picture.apply { retain() }, 0, SystemClock.elapsedRealtimeNanos())
            source.capturerObserver.onFrameCaptured(frame)
            frame.release()
        }, 0, 200, TimeUnit.MILLISECONDS)
        painter.scheduleWithFixedDelay({
            if (peer in peers) peer.getStats { report ->
                report.statsMap.values.filter { it.type == "outbound-rtp" }.forEach { note("sent $number frames ${it.members["framesEncoded"]} packets ${it.members["packetsSent"]}") }
            }
        }, 1, 1, TimeUnit.SECONDS)
        return json(JSONObject().put("sessionID", "s${offers.size}").put("sdp", peer.localDescription.description))
    }

    private fun wait(action: (SdpObserver) -> Unit) {
        val done = CountDownLatch(1)
        var failure: String? = null
        action(object : SdpObserver {
            override fun onCreateSuccess(description: SessionDescription) = Unit
            override fun onSetSuccess() = done.countDown()
            override fun onCreateFailure(error: String?) { failure = error; done.countDown() }
            override fun onSetFailure(error: String?) { failure = error; done.countDown() }
        })
        check(done.await(5, TimeUnit.SECONDS) && failure == null) { "WebRTC: $failure" }
    }

    /** The viewer's wire format, web/input-sender.js. */
    private fun record(data: ByteBuffer, binary: Boolean) {
        val bytes = ByteArray(data.remaining()).also(data::get)
        if (!binary) {
            messages += String(bytes, Charsets.UTF_8)
            note("message ${messages.last().take(60)}")
            return
        }
        val view = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        fun text(from: Int, length: Int) = String(bytes, from, length, Charsets.UTF_8)
        when (bytes[0].toInt()) {
            0x01 -> lastPointer = "${view.getShort(2).toInt() and 0xffff},${view.getShort(4).toInt() and 0xffff}"
            // A click says where, and takes the place of a move that has not left yet.
            0x02, 0x03 -> { lastPointer = "${view.getShort(3).toInt() and 0xffff},${view.getShort(5).toInt() and 0xffff}"; clicks += (if (bytes[0].toInt() == 2) "+" else "-") + bytes[2]; note("button ${clicks.last()}") }
            0x04 -> { wheel++; note("wheel") }
            0x05, 0x06 -> if (bytes[2].toInt() == 0) keys += (if (bytes[0].toInt() == 5) "+" else "-") + text(4, bytes[3].toInt() and 0xff)
            0x07 -> texts += text(3, view.getShort(1).toInt() and 0xffff)
        }
        Log.i("FakeHost", "$name input ${bytes[0]} keys=${keys.takeLast(4)} texts=${texts.takeLast(3)}")
    }

    private fun picture(display: String): JavaI420Buffer {
        val bitmap = Bitmap.createBitmap(WIDTH, HEIGHT, Bitmap.Config.ARGB_8888)
        Canvas(bitmap).run {
            scale(WIDTH / 1280f, WIDTH / 1280f)
            drawColor(color)
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.color = Color.rgb(235, 238, 243)
            drawRoundRect(180f, 120f, 900f, 560f, 16f, 16f, paint)
            paint.color = Color.rgb(205, 211, 221)
            drawRoundRect(180f, 120f, 900f, 170f, 16f, 16f, paint)
            paint.color = Color.argb(150, 10, 14, 20)
            drawRect(0f, 664f, 1280f, 720f, paint)
            paint.color = Color.rgb(30, 36, 46)
            paint.textSize = 60f
            drawText(name, 230f, 290f, paint)
            paint.textSize = 40f
            drawText("$platform · monitor $display", 230f, 370f, paint)
        }
        val pixels = IntArray(WIDTH * HEIGHT).also { bitmap.getPixels(it, 0, WIDTH, 0, 0, WIDTH, HEIGHT) }
        val buffer = JavaI420Buffer.allocate(WIDTH, HEIGHT)
        for (y in 0 until HEIGHT) for (x in 0 until WIDTH) {
            val pixel = pixels[y * WIDTH + x]
            val r = Color.red(pixel); val g = Color.green(pixel); val b = Color.blue(pixel)
            buffer.dataY.put(y * buffer.strideY + x, ((66 * r + 129 * g + 25 * b + 128 shr 8) + 16).toByte())
            if (x % 2 == 0 && y % 2 == 0) {
                val at = y / 2 * buffer.strideU + x / 2
                buffer.dataU.put(at, ((-38 * r - 74 * g + 112 * b + 128 shr 8) + 128).toByte())
                buffer.dataV.put(at, ((112 * r - 94 * g - 18 * b + 128 shr 8) + 128).toByte())
            }
        }
        return buffer
    }

    companion object {
        /** Everything that happened, in order, for the message of a failed test. */
        val diary = CopyOnWriteArrayList<String>()
        private var started = 0L

        fun startDiary() { diary.clear(); started = SystemClock.elapsedRealtime() }
        fun note(what: String) { diary += "%7.2f %s".format((SystemClock.elapsedRealtime() - started) / 1000.0, what) }

        private const val WIDTH = 960
        private const val HEIGHT = 540
        private val factory: PeerConnectionFactory by lazy {
            val context = InstrumentationRegistry.getInstrumentation().targetContext
            // The library is inside the test APK, which is not on the app's own library path.
            val apk = InstrumentationRegistry.getInstrumentation().context.applicationInfo.sourceDir
            PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context)
                .setNativeLibraryLoader { System.load("$apk!/lib/${Build.SUPPORTED_ABIS[0]}/lib$it.so"); true }
                .createInitializationOptions())
            PeerConnectionFactory.builder()
                .setVideoEncoderFactory(SoftwareVideoEncoderFactory())
                .setVideoDecoderFactory(DefaultVideoDecoderFactory(EglBase.create().eglBaseContext))
                .createPeerConnectionFactory()
        }
    }
}
