package com.dawunjung.tailremote.android

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import org.json.JSONObject

data class Release(val version: String, val url: String, val sha256: String)

object Updates {
    const val MANIFEST = "https://github.com/DAWUNJUNG/tailremote/releases/latest/download/latest.json"
    private const val DOWNLOADS = "https://github.com/DAWUNJUNG/tailremote/releases/download/"
    private const val MAX_APK = 200L * 1024 * 1024
    private val SHA256 = Regex("[0-9a-f]{64}")
    private val VERSION = Regex("""\d{1,3}\.\d{1,3}\.\d{1,3}""")
    private val FILE = Regex("""[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\.apk""")

    /** The newer release named by latest.json; null when up to date, malformed or hosted elsewhere. */
    fun newer(manifest: String, current: String): Release? = runCatching {
        val entry = JSONObject(manifest).getJSONObject("platforms").getJSONObject("android")
        val version = entry.getString("version").removePrefix("v")
        val url = entry.getJSONArray("urls").getString(0)
        val sha256 = entry.getString("sha256").lowercase()
        val fine = VERSION.matches(version) && SHA256.matches(sha256) &&
            url.startsWith(DOWNLOADS) && FILE.matches(url.removePrefix(DOWNLOADS))
        Release(version, url, sha256).takeIf { fine && isNewer(version, current) }
    }.getOrNull()

    fun isNewer(candidate: String, current: String): Boolean {
        val a = candidate.split('.').map(String::toInt)
        val b = current.split('.').map(String::toInt)
        return a.zip(b).firstOrNull { it.first != it.second }?.let { it.first > it.second } ?: false
    }

    /** Writes [input] to [target] and keeps the file only when its SHA-256 matches. */
    fun save(input: InputStream, target: File, sha256: String) {
        val digest = MessageDigest.getInstance("SHA-256")
        try {
            target.outputStream().use { output ->
                val buffer = ByteArray(64 * 1024)
                var total = 0L
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    total += count
                    if (total > MAX_APK) throw IOException("update is too large")
                    digest.update(buffer, 0, count)
                    output.write(buffer, 0, count)
                }
            }
            val actual = digest.digest().joinToString("") { "%02x".format(it) }
            if (actual != sha256) throw IOException("update does not match its checksum")
        } catch (error: Throwable) {
            target.delete()
            throw error
        }
    }
}
