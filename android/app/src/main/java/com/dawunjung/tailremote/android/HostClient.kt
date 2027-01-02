package com.dawunjung.tailremote.android

import android.webkit.CookieManager
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** The few requests the app makes itself; the viewer in the WebView makes all others. */
object HostClient {
    private const val MAX_BODY = 1_000_000

    suspend fun status(address: HostAddress): HostInfo? = withContext(Dispatchers.IO) {
        val answer = runCatching { HostInfo.parseStatus(about(address)) ?: throw IOException() }
        ConnectionLog.add(if (answer.isSuccess) R.string.log_answered else R.string.log_no_answer, address, answer.exceptionOrNull()?.javaClass?.simpleName)
        answer.getOrNull()
    }

    /** A computer that has not let this phone in yet tells at least its name; its own page then asks to be let in. */
    private fun about(address: HostAddress): String {
        val short = address.origin + "/api/device"
        return if (address.isPhone) get(short) else try { get("${address.origin}/api/status") } catch (error: NotLetIn) { get(short) }
    }

    private class NotLetIn : IOException("HTTP 401")

    /** Android apps cannot ask Tailscale for the device list, but a computer already added can. */
    suspend fun peers(address: HostAddress): List<HostInfo.Peer> = if (address.isPhone) emptyList() else withContext(Dispatchers.IO) {
        runCatching { HostInfo.parsePeers(get("${address.origin}/api/peers?refresh=1&all=1", 15_000), address) }.getOrDefault(emptyList())
    }

    suspend fun manifest(): String = withContext(Dispatchers.IO) { get(Updates.MANIFEST, 15_000, redirects = true) }

    fun open(url: String, timeout: Int, redirects: Boolean = false): HttpURLConnection {
        val to = URL(url)
        if (to.protocol != "https" && !Tailscale.leadsInside(to.host)) throw IOException("not in Tailscale")
        return (to.openConnection() as HttpURLConnection).apply {
            connectTimeout = timeout
            readTimeout = timeout
            instanceFollowRedirects = redirects
            useCaches = false
        }
    }

    private fun get(url: String, timeout: Int = 6_000, redirects: Boolean = false): String {
        val connection = open(url, timeout, redirects)
        try {
            if (connection.responseCode == 401) throw NotLetIn()
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val body = connection.inputStream.use { it.readUpTo(MAX_BODY) }
            return body.toString(Charsets.UTF_8)
        } finally {
            connection.disconnect()
        }
    }

    private fun InputStream.readUpTo(limit: Int): ByteArray {
        val output = java.io.ByteArrayOutputStream()
        val buffer = ByteArray(16 * 1024)
        while (true) {
            val count = read(buffer)
            if (count < 0) return output.toByteArray()
            if (output.size() + count > limit) throw IOException("answer is too large")
            output.write(buffer, 0, count)
        }
    }

    /** Same request the viewer's own upload makes. Files land in the computer's Downloads folder. */
    fun upload(address: HostAddress, name: String, size: Long, transferId: String, input: InputStream) {
        val connection = open("${address.origin}/api/files/upload", 30_000)
        try {
            connection.requestMethod = "POST"
            connection.doOutput = true
            connection.setFixedLengthStreamingMode(size)
            connection.setRequestProperty("Origin", address.origin)
            connection.setRequestProperty("Content-Type", "application/octet-stream")
            connection.setRequestProperty("X-Filename", URLEncoder.encode(name, "UTF-8").replace("+", "%20"))
            connection.setRequestProperty("X-Destination", "downloads")
            connection.setRequestProperty("X-Transfer-Id", transferId)
            addCookies(connection, address)
            connection.outputStream.use { input.copyTo(it, 64 * 1024) }
            if (connection.responseCode !in 200..299) throw IOException("HTTP ${connection.responseCode}")
        } finally {
            connection.disconnect()
        }
    }

    /** What a phone's link signs in with, kept as the phone itself would have it kept. */
    fun signIn(address: HostAddress, link: String) {
        val code = ACCESS_CODE.find(link)?.groupValues?.get(1)?.takeIf { address.isPhone } ?: return
        CookieManager.getInstance().setCookie(address.origin, "${PhoneServer.COOKIE}=$code; Path=/; HttpOnly; SameSite=Strict; Max-Age=31536000")
    }

    private val ACCESS_CODE = Regex("""/T/([0-9a-f]{32})\b""")

    fun addCookies(connection: HttpURLConnection, address: HostAddress) {
        CookieManager.getInstance().getCookie(address.origin)?.let { connection.setRequestProperty("Cookie", it) }
    }
}
