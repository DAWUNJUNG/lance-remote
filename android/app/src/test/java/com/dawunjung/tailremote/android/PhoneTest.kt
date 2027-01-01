package com.dawunjung.tailremote.android

import java.net.InetAddress
import java.net.Socket
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhoneAccessTest {
    private var time = 1_000_000L
    private val code = PhoneAccess.newCode()
    private val access = PhoneAccess({ code }) { time }

    @Test fun codeHas128Bits() {
        assertTrue(code.matches(Regex("[0-9a-f]{32}")))
        assertNotEquals(code, PhoneAccess.newCode())
    }

    @Test fun onlyTheWholeCodeFits() {
        assertEquals(PhoneAccess.Answer.YES, access.check("a", code))
        listOf("", code.dropLast(1), code + "0", code.uppercase() + " ").forEach { assertEquals(PhoneAccess.Answer.NO, PhoneAccess({ code }).check("a", it)) }
    }

    @Test fun guessingIsSlow() {
        repeat(5) { assertEquals(PhoneAccess.Answer.NO, access.check("a", "wrong$it")) }
        assertEquals(PhoneAccess.Answer.WAIT, access.check("a", "wrong6"))
        assertEquals("others do not wait", PhoneAccess.Answer.NO, access.check("b", "wrong"))
        assertEquals("a page that guesses does not lock out the right one", PhoneAccess.Answer.YES, access.check("a", code))
        assertEquals("nor does the right one allow more guesses", PhoneAccess.Answer.WAIT, access.check("a", "wrong7"))
        time += 60_000
        assertEquals(PhoneAccess.Answer.NO, access.check("a", "wrong8"))
    }

    @Test fun aPageWithAnOldCodeIsOneGuess() {
        repeat(50) { assertEquals(PhoneAccess.Answer.NO, access.check("a", "old")) }
        assertEquals(PhoneAccess.Answer.YES, access.check("a", code))
    }

    @Test fun onlyTheTailnetMayTalk() {
        fun may(address: String, door: String = "") = PhoneAccess.mayTalk(InetAddress.getByName(address), door)
        listOf("100.64.0.1", "100.127.255.254", "fd7a:115c:a1e0::1").forEach { assertTrue(it, may(it)) }
        listOf("0.0.0.0", "::", "127.0.0.1", "::1", "192.168.0.10", "10.0.2.15", "100.63.255.255", "100.128.0.1", "fd7a:115c:a1e1::1", "fe80::1", "8.8.8.8").forEach { assertFalse(it, may(it)) }
        assertTrue(may("10.0.2.2", "10.0.2.15"))
        assertFalse(may("10.0.3.2", "10.0.2.15"))
    }
}

class PhoneAskTest {
    private var time = 1_000_000L
    private var changes = 0
    private val asks = PhoneAsk({ time }) { changes++ }

    @Test fun nobodyHoldsThePlaceForever() {
        fun wait(id: String, seconds: Int) = repeat(seconds / 10) { time += 10_000; asks.look(id, "a") }
        wait(asks.start("a", "A")!!.id, 60)
        wait(asks.start("a", "A")!!.id, 60) // asked again in between: no more time than before
        assertNull("a has had its two minutes", asks.start("a", "A"))
        assertNotNull("now it is b's turn", asks.start("b", "B"))
        asks.clear()
        time += PhoneAsk.AFTER_NO
        assertNotNull(asks.start("a", "A"))
        asks.clear()
        // Gone away after a moment and back later: that is no reason to wait.
        wait(asks.start("a", "A")!!.id, 20)
        time += PhoneAsk.LONGEST
        assertNotNull(asks.start("a", "A"))
    }

    @Test fun aYesIsForTheOneThatAskedAndOnlyOnce() {
        val ask = asks.start("a", "desk")!!
        assertTrue(ask.number in 10..99)
        assertEquals(PhoneAsk.Answer.WAIT, asks.look(ask.id, "a"))
        asks.answer(ask.id, true)
        assertNull("answered", asks.open)
        assertEquals("another device with the same id", PhoneAsk.Answer.NO, asks.look(ask.id, "b"))
        assertEquals(PhoneAsk.Answer.YES, asks.look(ask.id, "a"))
        assertEquals(PhoneAsk.Answer.NO, asks.look(ask.id, "a"))
        assertEquals(2, changes)
    }

    @Test fun anOldButtonAnswersNothing() {
        val old = asks.start("a", "desk")!!
        val ask = asks.start("a", "desk")!!
        asks.answer(old.id, true)
        assertEquals(PhoneAsk.Answer.WAIT, asks.look(ask.id, "a"))
        assertEquals(PhoneAsk.Answer.NO, asks.look(old.id, "a"))
        asks.answer(ask.id, false)
        asks.answer(ask.id, true)
        assertEquals(PhoneAsk.Answer.NO, asks.look(ask.id, "a"))
    }

    @Test fun oneAtATimeAndNotRightAfterANo() {
        val ask = asks.start("a", "desk")!!
        assertNull(asks.start("b", "other"))
        asks.answer(ask.id, false)
        assertNull(asks.start("a", "desk"))
        assertEquals("b", asks.start("b", "other")?.from)
        time += PhoneAsk.AFTER_NO
        assertEquals("b went away without a word", "a", asks.start("a", "desk")?.from)
    }

    @Test fun onlyWhileItWaits() {
        val ask = asks.start("a", "desk")!!
        repeat(11) { time += 10_000; assertEquals(PhoneAsk.Answer.WAIT, asks.look(ask.id, "a")) }
        time += 10_000
        assertNull("nobody answered for long", asks.open)
        asks.answer(ask.id, true)
        assertEquals(PhoneAsk.Answer.NO, asks.look(ask.id, "a"))
        time += PhoneAsk.AFTER_NO
        val gone = asks.start("a", "desk")!!
        time += PhoneAsk.SILENT
        asks.answer(gone.id, true)
        assertEquals("a yes to somebody who left", PhoneAsk.Answer.NO, asks.look(gone.id, "a"))
        assertNull("asking, leaving and asking again gets the phone to itself", asks.start("a", "desk"))
        assertNotNull("somebody else may ask", asks.start("b", "laptop"))
        asks.clear()
        time += PhoneAsk.AFTER_NO
        val last = asks.start("a", "desk")!!
        asks.answer(last.id, true)
        asks.clear()
        assertEquals("a new code takes it back", PhoneAsk.Answer.NO, asks.look(last.id, "a"))
    }
}

class PhoneServerTest {
    private val code = PhoneAccess.newCode()
    private val calls = mutableListOf<String>()
    private val lost = java.util.concurrent.CountDownLatch(1)
    private var ownAddress = false
    private val asks = PhoneAsk {}
    private val server = PhoneServer(PhoneAccess({ code }), asks, { "desk" }, { it.isLoopbackAddress }, { ownAddress }, { if (it == "index.html" || it == "app.js") "file $it".toByteArray() else null },
        { calls += "${it.method} ${it.path} ${it.body.size}"; check(it.path != "/api/broken"); PhoneServer.Response(200, "{}") }, { """{"name":"Phone"}""" }, { lost.countDown() })
    private val home = InetAddress.getByName("127.0.0.1")
    private val port = java.net.ServerSocket(0).use { it.localPort }

    @After fun close() = server.close()

    private fun send(request: String, body: String = ""): String {
        server.listen(listOf(InetAddress.getByName("127.0.0.1")), port)
        Socket("127.0.0.1", port).use {
            it.soTimeout = 5000
            it.getOutputStream().write((request.replace("\n", "\r\n") + "\r\n\r\n" + body).toByteArray())
            return it.getInputStream().readBytes().toString(Charsets.UTF_8)
        }
    }
    private fun status(answer: String) = answer.substringAfter(' ').take(3).toInt()
    private val host = "Host: phone.tail1234.ts.net:7444"
    private val own = "$host\nOrigin: http://phone.tail1234.ts.net:7444"

    @Test fun strangersLearnOnlyTheName() {
        assertTrue(send("GET /api/device HTTP/1.1\n$host").endsWith("""{"name":"Phone"}"""))
        for (path in listOf("/api", "/api/status", "/api/offer", "/api/anything", "/api/")) assertEquals(path, 401, status(send("GET $path HTTP/1.1\n$host")))
        assertEquals(401, status(send("POST /api/offer HTTP/1.1\n$own\nContent-Length: 2", "{}")))
        assertEquals(401, status(send("GET /api/status HTTP/1.1\n$host\nCookie: tr_auth=${"0".repeat(32)}")))
        assertTrue(calls.isEmpty())
    }

    @Test fun theCodeOpens() {
        val link = send("GET /T/$code HTTP/1.1\n$host")
        assertEquals(302, status(link))
        assertTrue("Set-Cookie: tr_auth=$code; HttpOnly; SameSite=Lax" in link)
        assertFalse("Set-Cookie" in send("GET /T/${"1".repeat(32)} HTTP/1.1\n$host"))
        assertEquals(200, status(send("GET /api/status HTTP/1.1\n$host\nCookie: a=b; tr_auth=$code")))
        val body = """{"token":"$code"}"""
        assertEquals(200, status(send("POST /api/auth HTTP/1.1\n$own\nContent-Length: ${body.length}", body)))
        assertEquals(listOf("GET /api/status 0"), calls)
    }

    @Test fun thePersonAtThePhoneLetsIn() {
        fun ask(body: String, head: String = own) = send("POST /api/ask HTTP/1.1\n$head\nContent-Length: ${body.length}", body)
        assertEquals("another page", 403, status(ask("{}", "$host\nOrigin: http://evil.example")))
        assertNull(asks.open)
        val made = org.json.JSONObject(ask("{}").substringAfter("\r\n\r\n"))
        val open = asks.open!!
        assertEquals("desk", open.name)
        assertEquals(open.number, made.getInt("number"))
        val look = """{"id":"${made.getString("id")}"}"""
        assertTrue(ask(look).run { endsWith("""{"waiting":true}""") && code !in this })
        asks.answer(open.id, true)
        assertTrue("Set-Cookie: tr_auth=$code; HttpOnly; SameSite=Strict" in ask(look))
        assertEquals("once", 403, status(ask(look)))
        asks.answer(org.json.JSONObject(ask("{}").substringAfter("\r\n\r\n")).getString("id"), false)
        assertEquals("not again right away", 429, status(ask("{}")))
        assertTrue(calls.isEmpty())
    }

    @Test fun otherPagesMayNotAct() {
        val cookie = "Cookie: tr_auth=$code"
        assertEquals(403, status(send("POST /api/offer HTTP/1.1\n$host\n$cookie")))
        assertEquals(403, status(send("POST /api/offer HTTP/1.1\n$host\nOrigin: http://evil.example\n$cookie")))
        assertEquals("a name somebody pointed here", 403, status(send("GET /api/status HTTP/1.1\nHost: evil.example:7444\n$cookie")))
        assertEquals(400, status(send("GET /api/status HTTP/1.1\n$cookie")))
        assertTrue(calls.isEmpty())
    }

    @Test fun limits() {
        assertEquals(431, status(send("GET / HTTP/1.1\n$host\nX: ${"a".repeat(17_000)}")))
        val offer = "x".repeat(5000)
        assertEquals("an old code is told apart from a large request", 401, status(send("POST /api/offer HTTP/1.1\n$own\nCookie: tr_auth=${"0".repeat(32)}\nContent-Length: 5000", offer)))
        assertEquals("nothing large is kept of somebody without the code", 401, status(send("POST /api/auth HTTP/1.1\n$own\nContent-Length: 5000", """{"token":"$code","x":"${"y".repeat(5000 - 51)}"}""")))
        assertEquals(413, status(send("POST /api/offer HTTP/1.1\n$own\nContent-Length: 1000001")))
        assertEquals(413, status(send("POST /api/offer HTTP/1.1\n$own\nCookie: tr_auth=$code\nContent-Length: 1000001")))
        assertEquals(400, status(send("POST /api/offer HTTP/1.1\n$own\nContent-Length: -1")))
        assertEquals(400, status(send("GET / HTTP/1.1\n$host\n$host")))
        assertEquals(411, status(send("POST /api/offer HTTP/1.1\n$own\nTransfer-Encoding: chunked")))
        assertEquals(400, status(send("nonsense")))
    }

    @Test fun onlyTheViewersFiles() {
        assertTrue(send("GET / HTTP/1.1\n$host").endsWith("file index.html"))
        assertTrue(send("GET /display/1 HTTP/1.1\n$host").endsWith("file index.html"))
        assertTrue(send("GET /app.js?v=1 HTTP/1.1\n$host").endsWith("file app.js"))
        for (path in listOf("/../shared_prefs/settings.xml", "/%2e%2e/x", "//x", "/.hidden", "/missing.js")) assertEquals(path, 404, status(send("GET $path HTTP/1.1\n$host")))
    }

    @Test fun anotherAppOnThePhoneIsNotAnswered() {
        ownAddress = true
        assertEquals("", runCatching { send("GET /api/device HTTP/1.1\n$host") }.getOrDefault(""))
    }

    @Test fun anErrorStaysWithItsRequest() {
        assertEquals(500, status(send("GET /api/broken HTTP/1.1\n$host\nCookie: tr_auth=$code")))
        assertEquals(200, status(send("GET /api/status HTTP/1.1\n$host\nCookie: tr_auth=$code")))
    }

    private fun isCut(socket: Socket) = runCatching { socket.soTimeout = 2000; socket.getInputStream().read() }.fold({ it < 0 }, { it !is java.net.SocketTimeoutException })

    @Test fun oneDeviceCannotHoldEverything() {
        server.listen(listOf(home), port)
        val silent = List(14) { Socket("127.0.0.1", port) }
        try {
            assertTrue("the last ones are turned away", silent.drop(10).all(::isCut))
            server.close()
            assertTrue("off ends the others too", silent.take(10).all(::isCut))
        } finally { silent.forEach { it.close() } }
    }

    @Test fun listensAgain() {
        server.listen(listOf(home), port)
        val sockets = PhoneServer::class.java.getDeclaredField("sockets").apply { isAccessible = true }.get(server) as Map<*, *>
        (sockets.values.single() as java.net.ServerSocket).close()
        assertTrue("says that it ended", lost.await(5, java.util.concurrent.TimeUnit.SECONDS))
        assertEquals(302, status(send("GET /T/$code HTTP/1.1\n$host")))
    }

    @Test fun tellsWhenAnotherAppHasThePort() {
        java.net.ServerSocket(port, 5, home).use {
            assertTrue(server.listen(listOf(home), port).isEmpty())
            assertTrue(server.taken)
        }
        assertEquals(setOf(home), server.listen(listOf(home), port))
        assertFalse(server.taken)
    }

    @Test fun listensOnlyWhereItMay() {
        assertTrue(server.listen(listOf(InetAddress.getByName("0.0.0.0")), port).isEmpty())
        assertEquals(1, server.listen(listOf(InetAddress.getByName("127.0.0.1")), port).size)
        assertTrue("the address is gone", server.listen(emptyList(), port).isEmpty())
        assertTrue(runCatching { Socket("127.0.0.1", port).close() }.isFailure)
    }
}

class PhoneNodesTest {
    private class Node(override val id: String = "", override val text: String = "", override val description: String = "", private val inside: List<Node> = emptyList(),
        override val isClickable: Boolean = false, override val isEditable: Boolean = false, override val isPassword: Boolean = false, override val packageName: String = "com.android.systemui",
        override val place: IntArray? = intArrayOf(0, 0, 9, 9)) : PhoneNode {
        override val children get() = inside.asSequence()
        override fun click() = true
    }
    private val ui = "com.android.systemui:id/"

    @Test fun aBlackScreenTellsItsButtonsButNotWhatIsTyped() {
        val app = "com.example.bank"
        fun one(text: String = "", description: String = "", inside: List<Node> = emptyList(), clickable: Boolean = true, editable: Boolean = false, password: Boolean = false, place: IntArray? = intArrayOf(1, 2, 3, 4)) =
            Node("", text, description, inside, clickable, editable, password, app, place)
        val root = one(clickable = false, inside = listOf(one("Balance 1,000", clickable = false), one("  Go\n on "), one("1234", "PIN", password = true, editable = true), one("me@example.com", editable = true),
            one(inside = listOf(one("Pay", clickable = false))), one("Gone", place = null)))
        assertEquals(listOf("Go on", "PIN", "", "Pay"), PhoneNodes.buttons(listOf(root)).map { it.text })
    }

    @Test fun whatOnlyAHandMayPress() {
        val installer = "com.google.android.packageinstaller"
        fun dialog(vararg ids: String, app: String = installer) = Node(inside = ids.map { Node("android:id/$it", isClickable = true, packageName = app) }, packageName = app)
        assertTrue("permissions and Play Protect hide the whole window", PhoneNodes.handOnly(null))
        assertTrue("\"Install\" alone is hidden", PhoneNodes.handOnly(dialog("button2")))
        assertFalse("removing an app", PhoneNodes.handOnly(dialog("button1", "button2")))
        assertFalse("another app's \"Cancel\"", PhoneNodes.handOnly(dialog("button2", app = "com.example")))
    }
    private fun key(id: String, text: String = "", description: String = "", inside: List<Node> = emptyList()) = Node(id, text, description, inside, isClickable = true)
    private val words = PhoneNodes.Words("Enter", "Delete")

    /** As Android 15 and 16 give it. */
    private val plain = listOf(Node(inside = listOf(Node(ui + "keyguard_pin_view", inside =
        listOf(Node(ui + "pinEntry", isPassword = true)) + (0..9).map { key("${ui}key$it", inside = listOf(Node("${ui}digit_text", "$it"))) } + key("${ui}key_enter", description = "Enter") + key("${ui}delete_button", description = "Delete")))))

    /** As a maker's own lock screen may look: no ids on the keys, letters next to the digits, words in Korean. */
    private val other = listOf(Node(inside = listOf(Node(text = "12:00"), Node(text = "1"), Node(ui + "keypad", inside =
        listOf("1", "2 ABC", "3 DEF", "4 GHI", "5 JKL", "6 MNO", "7 PQRS", "8 TUV", "9 WXYZ", "0").map { key("", it) } + key("", description = "확인") + key("", description = "삭제")))))

    @Test fun findsThePadByItself() {
        assertEquals(PhoneNodes.Lock.PIN, PhoneNodes.lock(plain))
        assertEquals(PhoneNodes.Lock.PIN, PhoneNodes.lock(other))
        for (digit in 0..9) {
            assertEquals("${ui}key$digit", PhoneNodes.key(plain, "$digit", words)?.id)
            assertEquals("$digit", PhoneNodes.key(other, "$digit", words)?.text?.take(1))
            assertTrue(PhoneNodes.key(other, "$digit", words)!!.isClickable)
        }
        assertEquals("${ui}key_enter", PhoneNodes.key(plain, "enter", words)?.id)
        assertEquals("${ui}delete_button", PhoneNodes.key(plain, "delete", words)?.id)
        val korean = PhoneNodes.Words("확인", "삭제")
        assertEquals("확인", PhoneNodes.key(other, "enter", korean)?.description)
        assertEquals("삭제", PhoneNodes.key(other, "delete", korean)?.description)
        assertNull(PhoneNodes.key(plain, "12", words))
    }

    @Test fun neverPressesAnotherAppsButtons() {
        val evil = "com.example.evil"
        fun pad(owner: String) = Node("$owner:id/root", packageName = owner, inside =
            (0..9).map { Node("$owner:id/key$it", "$it", isClickable = true, packageName = owner) } + Node("$owner:id/key_enter", "OK", isClickable = true, packageName = owner) + Node("$owner:id/keyguard_message_area", "Wrong PIN", packageName = owner))
        for (fake in listOf(
            Node(inside = listOf(pad(evil))),
            // From the system's own layouts, so that only its place gives it away.
            Node(inside = listOf(Node(ui + "expandableNotificationRow", inside = listOf(pad("com.android.systemui"))))),
            Node(inside = listOf(Node(ui + "media_carousel", inside = listOf(pad("com.android.systemui"))))),
        )) {
            assertEquals(PhoneNodes.Lock.SWIPE, PhoneNodes.lock(listOf(fake)))
            for (name in listOf("7", "enter", "delete")) assertNull(PhoneNodes.key(listOf(fake), name, words))
            assertEquals("", PhoneNodes.message(listOf(fake)))
            assertEquals("the real one in front of it", "${ui}key7", PhoneNodes.key(listOf(fake) + plain, "7", words)?.id)
        }
        val shade = listOf(Node(inside = listOf(Node(text = "Lance Remote", packageName = "com.dawunjung.tailremote.android"), Node(text = "Lance Remote"), Node("android:id/button1", "Buy", isClickable = true, packageName = evil))))
        assertNull(PhoneNodes.consent(shade, "Lance Remote"))
    }

    @Test fun noPadNoPress() {
        val clock = listOf(Node(inside = listOf(key("", "1"), key("", "2:15"), key("", "20"))))
        assertEquals(PhoneNodes.Lock.SWIPE, PhoneNodes.lock(clock))
        assertNull(PhoneNodes.key(clock, "1", words))
    }

    @Test fun tellsTheKindOfLock() {
        assertEquals(PhoneNodes.Lock.PASSWORD, PhoneNodes.lock(listOf(Node(ui + "passwordEntry", isEditable = true, isPassword = true))))
        assertEquals(PhoneNodes.Lock.PATTERN, PhoneNodes.lock(listOf(Node(ui + "lockPatternView"))))
        // Three wrong ones lock the SIM card itself.
        assertEquals(PhoneNodes.Lock.SIM, PhoneNodes.lock(plain + Node(ui + "keyguard_sim_pin_view")))
        assertEquals("Wrong PIN Try again in 30 seconds.", PhoneNodes.message(listOf(Node(ui + "bouncer_primary_message_view", "Wrong PIN"), Node(ui + "bouncer_secondary_message_view", "Try again in 30 seconds."))))
    }

    @Test fun agreesOnlyToItsOwnQuestion() {
        fun dialog(app: String) = listOf(Node(inside = listOf(Node("android:id/alertTitle", "Share your screen with $app?"), key("android:id/button2", "Cancel"), key("android:id/button1", "Share screen"))))
        assertEquals("Share screen", PhoneNodes.consent(dialog("Lance Remote"), "Lance Remote")?.text)
        assertNull(PhoneNodes.consent(dialog("Something else"), "Lance Remote"))
    }
}

class HangulTest {
    private fun typed(keys: String): String {
        val hangul = Hangul()
        var text = ""
        for (key in keys) {
            val change = if (key == '<') hangul.back() ?: Hangul.Change(true, "") else hangul.type(key.lowercaseChar(), key.isUpperCase())
            if (change == null) { hangul.reset(); text += key; continue }
            if (change.replace) text = text.dropLast(1)
            text += change.text
        }
        return text
    }

    @Test fun composes() {
        assertEquals("안녕하세요", typed("dkssudgktpdy"))
        assertEquals("값이 없다", typed("rkqtdl djqtek"))
        assertEquals("뷁", typed("qnpfr"))
        assertEquals("닭을 꿨어", typed("ekfrdmf RnjTdj"))
        assertEquals("넓이 괜찮아", typed("sjfqdl rhoscksgdk"))
        assertEquals("ㅋㅋㅋ ㅠㅠ", typed("zzz bb"))
        assertEquals("과자", typed("rhkwk"))
        assertEquals("외가", typed("dhlrk"))
    }

    @Test fun takesLettersBack() {
        assertEquals("아", typed("dks<"))
        assertEquals("갑", typed("rkqt<"))
        assertEquals("고", typed("rhk<"))
        assertEquals("", typed("r<"))
        assertEquals("가", typed("rkrk<<"))
    }
}

class PictureSizeTest {
    private val any = { _: Int, _: Int -> true }

    @Test fun fitsTheViewerInAnyPosition() {
        assertEquals(PictureSize(1080, 2400), PictureSize.fit(1080, 2400, 4096, 4096, any))
        assertEquals(PictureSize(576, 1280), PictureSize.fit(1080, 2400, 1280, 800, any))
        assertEquals(PictureSize(1280, 576), PictureSize.fit(2400, 1080, 800, 1280, any))
        val small = PictureSize.fit(1440, 3120, 4096, 4096) { width, height -> width <= 2048 && height <= 2048 }
        assertTrue(small.height in 1600..2048 && small.width % 2 == 0 && small.height % 2 == 0)
    }

    @Test fun findsTheStartOfAStream() {
        fun at(vararg bytes: Int) = java.nio.ByteBuffer.wrap(ByteArray(bytes.size) { bytes[it].toByte() })
        assertTrue(PhonePicture.startsWithParameters(at(0, 0, 0, 1, 0x67, 1), 0, 6))
        assertTrue(PhonePicture.startsWithParameters(at(9, 0, 0, 1, 0x27, 1), 1, 5))
        assertFalse(PhonePicture.startsWithParameters(at(0, 0, 0, 1, 0x65, 1), 0, 6))
    }
}

class PinchTest {
    private fun pinch(y: Float, grows: Boolean) = Pinch(540f, y, grows, 2400f, 2.625f)

    @Test fun fingersStayOnTheScreenAndFarEnoughApart() {
        for (y in listOf(0f, 1200f, 2400f)) for (times in listOf(1.1f, 0.9f, 4f, 0.25f)) {
            val fingers = pinch(y, times > 1)
            var steps = 0
            do {
                assertTrue("$y $times", fingers.top >= 2400 * 0.109f && fingers.top + fingers.span <= 2400 * 0.891f)
                assertTrue("$y $times", fingers.span >= 179 * 2.625f)
            } while (fingers.grow(times) && ++steps < 100)
            assertTrue("$y $times moves, and ends", steps in 1..99)
        }
    }

    @Test fun itGrowsAsMuchAsAsked() {
        val fingers = pinch(1200f, true)
        val before = fingers.span
        assertTrue(fingers.grow(1.5f))
        assertEquals(before * 1.5f, fingers.span, 0.01f)
    }
}
