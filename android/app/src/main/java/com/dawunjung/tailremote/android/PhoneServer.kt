package com.dawunjung.tailremote.android

import java.io.ByteArrayOutputStream
import java.io.Closeable
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * The few HTTP calls a viewer needs, on the phone's Tailscale addresses and nowhere else. Everything that
 * arrives is untrusted: sizes, times and the number of connections are limited here, and whoever does not
 * know the access code gets the viewer's own (public) files and nothing about this phone but its name.
 */
class PhoneServer(
    private val access: PhoneAccess,
    private val asks: PhoneAsk,
    /** What the tailnet calls a device; may take a moment. */
    private val nameOf: (String) -> String,
    private val mayTalk: (InetAddress) -> Boolean,
    /** One of this phone's own addresses: another app on it. Nobody controls a phone from itself. */
    private val isOwn: (InetAddress) -> Boolean,
    private val file: (path: String) -> ByteArray?,
    private val api: (Request) -> Response,
    private val device: () -> String,
    /** A listener ended by itself: [listen] again. */
    private val lost: () -> Unit,
) : Closeable {
    class Request(val method: String, val path: String, val headers: Map<String, String>, val body: ByteArray, val from: String) {
        /** Null with more than one: cookies do not know ports, so another program of this phone may have set one too. */
        val cookie: String? get() = headers["cookie"]?.split(';')?.map { it.trim() }?.filter { it.startsWith("$COOKIE=") }?.singleOrNull()?.substringAfter('=')
    }

    class Response(val status: Int, val body: ByteArray = ByteArray(0), val type: String = "application/json", val headers: List<Pair<String, String>> = emptyList()) {
        constructor(status: Int, json: String) : this(status, json.toByteArray())
    }

    private class Refused(val response: Response) : IOException()

    private val sockets = HashMap<InetAddress, ServerSocket>()
    private val clients = HashSet<Socket>()
    private var closed = false

    /** Another app has the port, and may have been taken for this phone. */
    @Volatile var taken = false
        private set

    private val workers = ThreadPoolExecutor(0, MAX_CONNECTIONS, 10, TimeUnit.SECONDS, SynchronousQueue()) { thread(start = false, isDaemon = true, name = "phone-http", block = it::run) }

    /** Listens on exactly these; called again whenever they change. Returns the ones that work. */
    @Synchronized fun listen(addresses: Collection<InetAddress>, port: Int): Set<InetAddress> {
        val wanted = addresses.filter(mayTalk).toSet()
        (sockets.keys - wanted).forEach { sockets.remove(it)?.close() }
        taken = false
        for (address in wanted - sockets.keys) {
            val socket = ServerSocket()
            try {
                socket.reuseAddress = true
                socket.bind(InetSocketAddress(address, port), 16)
            } catch (error: IOException) {
                if ("in use" in error.message.orEmpty()) taken = true
                socket.close()
                continue
            }
            sockets[address] = socket
            thread(isDaemon = true, name = "phone-accept") { accept(address, socket) }
        }
        return sockets.keys.toSet()
    }

    @Synchronized override fun close() {
        sockets.values.forEach { it.close() }
        sockets.clear()
        workers.shutdown()
        synchronized(clients) { closed = true; clients.forEach { it.close() } }
    }

    private fun accept(address: InetAddress, socket: ServerSocket) {
        while (true) {
            val client = try { socket.accept() } catch (_: IOException) { break }
            // Linux also takes a packet for the Tailscale address from the Wi-Fi: look at who is asking.
            if (!mayTalk(client.inetAddress) || isOwn(client.inetAddress) || !admit(client)) { client.close(); continue }
            try { workers.execute { try { serve(client) } finally { leave(client) } } } catch (_: RejectedExecutionException) { leave(client) }
        }
        socket.close()
        if (synchronized(this) { sockets.remove(address, socket) }) lost()
    }

    /** One device alone cannot keep the others out. */
    private fun admit(client: Socket) = synchronized(clients) { !closed && clients.count { it.inetAddress == client.inetAddress } < MAX_FROM_ONE && clients.add(client) }

    private fun leave(client: Socket) {
        client.close()
        synchronized(clients) { clients.remove(client) }
    }

    private fun serve(client: Socket) = try {
        client.soTimeout = 10_000
        try {
            val request = read(client.getInputStream(), client.inetAddress.hostAddress.orEmpty())
            // Nothing that goes wrong for one viewer may end the whole app.
            write(client, try { answer(request) } catch (error: RuntimeException) { error(500, "Failed: ${error.javaClass.simpleName}") })
        } catch (refused: Refused) {
            write(client, refused.response)
            // Closing on what is still coming would reset the line before the answer is read.
            client.soTimeout = 500
            val rest = ByteArray(8192)
            var left = 16
            while (left-- > 0 && client.getInputStream().read(rest) >= 0) Unit
        }
    } catch (_: IOException) {
        // It went away.
    }

    internal fun read(input: InputStream, from: String): Request {
        val deadline = System.nanoTime() + 20_000_000_000
        fun late() { if (System.nanoTime() > deadline) throw IOException("too slow") }
        val head = ByteArrayOutputStream()
        var end = 0
        while (end < 4) {
            val byte = input.read()
            if (byte < 0) throw IOException("ended")
            head.write(byte)
            if (head.size() > MAX_HEAD) throw Refused(error(431, "Request too large."))
            end = if (byte == (if (end % 2 == 0) 13 else 10)) end + 1 else if (byte == 13) 1 else 0
            late()
        }
        val lines = head.toString("ISO-8859-1").trimEnd().split("\r\n")
        val first = lines[0].split(' ')
        if (first.size != 3 || !first[2].startsWith("HTTP/1.") || !first[1].startsWith("/")) throw Refused(error(400, "Bad request."))
        val headers = HashMap<String, String>()
        for (line in lines.drop(1)) {
            val name = line.substringBefore(':', "").lowercase()
            if (name.isEmpty() || name.any { it <= ' ' } || headers.put(name, line.substringAfter(':').trim()) != null && name in SINGLE) throw Refused(error(400, "Bad request."))
        }
        if ("transfer-encoding" in headers) throw Refused(error(411, "Length required."))
        val length = headers["content-length"]?.let { it.toIntOrNull()?.takeIf { size -> size >= 0 } ?: throw Refused(error(400, "Bad request.")) } ?: 0
        val request = Request(first[0], first[1].substringBefore('?'), headers, ByteArray(0), from)
        if (length == 0) return request
        if (length > MAX_BODY) throw Refused(error(413, "Request too large."))
        // Only who is signed in may send more than a code. Of anybody else it is read past, so that they learn what is missing.
        val kept = length <= MAX_CODE_BODY || signedIn(request) == PhoneAccess.Answer.YES
        val body = ByteArray(if (kept) length else MAX_CODE_BODY)
        var at = 0
        while (at < length) {
            val start = if (kept) at else 0
            val count = input.read(body, start, minOf(length - at, body.size - start))
            if (count < 0) throw IOException("ended")
            at += count
            late()
        }
        return Request(request.method, request.path, headers, if (kept) body else ByteArray(0), from)
    }

    private fun signedIn(request: Request): PhoneAccess.Answer? = request.cookie?.let { access.check(request.from, it) }

    internal fun answer(request: Request): Response {
        val host = request.headers["host"] ?: return error(400, "Host required.")
        if (!knownName(host)) return error(403, "Unknown host name.")
        if (request.method != "GET" && request.headers["origin"] != "http://$host") return error(403, "Open this action from Lance Remote.")
        val path = request.path
        if (request.method == "GET" && (path.startsWith("/T/") || path.startsWith("/t/"))) {
            val right = access.check(request.from, path.substring(3)) == PhoneAccess.Answer.YES
            return Response(302, headers = listOf("Location" to "/") + if (right) listOf(cookie(path.substring(3), "Lax")) else emptyList())
        }
        if (path == "/api/device" && request.method == "GET") return Response(200, device())
        if (path == "/api/auth" && request.method == "POST") {
            val given = runCatching { org.json.JSONObject(request.body.toString(Charsets.UTF_8)).getString("token") }.getOrDefault("")
            return when (access.check(request.from, given)) {
                PhoneAccess.Answer.YES -> Response(200, "{}".toByteArray(), headers = listOf(cookie(given, "Strict")))
                PhoneAccess.Answer.NO -> error(401, "Invalid access token.", auth = true)
                PhoneAccess.Answer.WAIT -> wait()
            }
        }
        if (path == "/api/ask" && request.method == "POST") return ask(request)
        if (path == "/api" || path.startsWith("/api/")) return when (signedIn(request)) {
            PhoneAccess.Answer.YES -> api(request)
            PhoneAccess.Answer.WAIT -> wait()
            PhoneAccess.Answer.NO -> error(401, "Authentication required.", auth = true, headers = listOf("Set-Cookie" to "$COOKIE=; Path=/; Max-Age=0"))
            null -> error(401, "Authentication required.", auth = true)
        }
        if (request.method != "GET") return error(405, "Not allowed.")
        // The viewer itself: the same public files for everybody.
        val name = if (path == "/" || path == "/index.html" || path.startsWith("/display/")) "index.html" else path.drop(1).takeIf(WebAssets::isSafe)
        val content = name?.let(file) ?: return Response(404, "Not found".toByteArray(), "text/plain")
        return Response(200, content, WebAssets.mimeType(name) + if (name.endsWith("html")) "; charset=utf-8" else "", listOf("Content-Security-Policy" to "frame-ancestors 'self'; object-src 'none'"))
    }

    /** Without a code: the person at the phone is asked. With the `id` of the question: how it stands. */
    private fun ask(request: Request): Response {
        val id = runCatching { org.json.JSONObject(request.body.toString(Charsets.UTF_8)).getString("id") }.getOrDefault("")
        if (id.isEmpty()) {
            val made = asks.start(request.from, nameOf(request.from)) ?: return error(429, "The phone cannot be asked now.", code = "ask-later")
            return Response(200, org.json.JSONObject().put("id", made.id).put("number", made.number).toString())
        }
        return when (asks.look(id, request.from)) {
            PhoneAsk.Answer.WAIT -> Response(200, """{"waiting":true}""")
            PhoneAsk.Answer.YES -> Response(200, "{}".toByteArray(), headers = listOf(cookie(access.code(), "Strict")))
            PhoneAsk.Answer.NO -> error(403, "Not allowed on the phone.", code = "ask-refused")
        }
    }

    private fun write(client: Socket, response: Response) {
        val head = StringBuilder("HTTP/1.1 ${response.status} ${REASONS[response.status] ?: "Error"}\r\n")
        (response.headers + listOf(
            "Content-Type" to response.type, "Content-Length" to "${response.body.size}", "Cache-Control" to "no-store", "Connection" to "close",
            "X-Content-Type-Options" to "nosniff", "X-Frame-Options" to "SAMEORIGIN", "Referrer-Policy" to "no-referrer",
        )).forEach { (name, value) -> head.append("$name: $value\r\n") }
        client.getOutputStream().run {
            write(head.append("\r\n").toString().toByteArray(Charsets.ISO_8859_1))
            write(response.body)
            flush()
        }
        client.shutdownOutput()
    }

    /** A page under another name cannot point that name at this phone and use it. */
    private fun knownName(host: String): Boolean {
        val name = host.replace(Regex(":\\d+$"), "").trim('[', ']').lowercase()
        if (name.endsWith(".ts.net")) return true
        // Only literals: nothing is looked up here.
        return (name.matches(Regex("[0-9.]+")) || ':' in name) && runCatching { mayTalk(InetAddress.getByName(name)) }.getOrDefault(false) ||
            BuildConfig.PHONE_DOOR.isNotEmpty() && name == "127.0.0.1"
    }

    companion object {
        const val COOKIE = "tr_auth"
        private const val MAX_CONNECTIONS = 24
        private const val MAX_FROM_ONE = 10
        private const val MAX_HEAD = 16 * 1024
        private const val MAX_CODE_BODY = 1024
        private const val MAX_BODY = 1_000_000
        private val SINGLE = setOf("host", "content-length", "origin", "cookie")
        private val REASONS = mapOf(200 to "OK", 302 to "Found", 400 to "Bad Request", 401 to "Unauthorized", 403 to "Forbidden", 404 to "Not Found", 405 to "Method Not Allowed", 429 to "Too Many Requests")

        fun error(status: Int, message: String, auth: Boolean = false, headers: List<Pair<String, String>> = emptyList(), code: String? = null) =
            Response(status, org.json.JSONObject().put("error", message).putOpt("code", code).apply { if (auth) put("authRequired", true) }.toString().toByteArray(), headers = headers)

        private fun wait() = error(429, "Too many failed attempts. Try again in a minute.", auth = true, headers = listOf("Retry-After" to "60"))
        private fun cookie(code: String, site: String) = "Set-Cookie" to "$COOKIE=$code; HttpOnly; SameSite=$site; Path=/; Max-Age=31536000"
    }
}
