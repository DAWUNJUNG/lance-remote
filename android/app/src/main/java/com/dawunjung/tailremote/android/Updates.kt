package com.dawunjung.tailremote.android

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.KeyFactory
import java.security.MessageDigest
import java.security.NoSuchAlgorithmException
import java.security.Signature
import java.security.spec.X509EncodedKeySpec
import java.util.Base64
import org.json.JSONObject

data class Release(val version: String, val url: String, val sha256: String)

object Updates {
    const val MANIFEST = "https://github.com/DAWUNJUNG/tailremote/releases/latest/download/latest.json"
    private const val DOWNLOADS = "https://github.com/DAWUNJUNG/tailremote/releases/download/"
    private const val MAX_APK = 200L * 1024 * 1024
    private val SHA256 = Regex("[0-9a-f]{64}")
    private val VERSION = Regex("""\d{1,3}\.\d{1,3}\.\d{1,3}""")
    private val FILE = Regex("""[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\.apk""")

    /** Ed25519, the same key as TR_UPDATE_PUBLIC_KEY_B64 in shared/update_trust.h. */
    const val PUBLIC_KEY = "fRN5QJKO9UKBT0Q3J4rcqFbVE7h3aYNYtYhpv+EQLGA="
    private val SIGNATURE = Regex(""","signature":"([A-Za-z0-9+/]{86}==)"\}\s*$""")
    private val ED25519_PREFIX = byteArrayOf(0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00)

    /**
     * latest.json ends with its own signature over every byte before it. Android before 13 cannot check
     * Ed25519; there the APK's signing certificate ([Updater]) is the proof, as it is everywhere.
     */
    fun isSigned(manifest: String, publicKey: String = PUBLIC_KEY): Boolean {
        val end = SIGNATURE.find(manifest) ?: return false
        return try {
            val key = KeyFactory.getInstance("Ed25519").generatePublic(X509EncodedKeySpec(ED25519_PREFIX + Base64.getDecoder().decode(publicKey)))
            Signature.getInstance("Ed25519").run {
                initVerify(key)
                update(manifest.substring(0, end.range.first).toByteArray())
                verify(Base64.getDecoder().decode(end.groupValues[1]))
            }
        } catch (_: NoSuchAlgorithmException) {
            true
        } catch (_: Exception) {
            false
        }
    }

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
