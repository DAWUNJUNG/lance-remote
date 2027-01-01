package com.dawunjung.tailremote.android

import java.io.File
import java.io.IOException
import java.io.InputStream
import java.security.MessageDigest
import java.util.Base64
import org.json.JSONObject

data class Release(val version: String, val url: String, val sha256: String, val notes: String)

object Updates {
    /** This repository's releases on GitHub. Only a debug build can be pointed elsewhere, to rehearse an update. */
    const val MANIFEST = "${BuildConfig.RELEASES}/latest/download/latest.json"
    private const val DOWNLOADS = "${BuildConfig.RELEASES}/download/"
    private const val MAX_APK = 200L * 1024 * 1024
    private val SHA256 = Regex("[0-9a-f]{64}")
    private val VERSION = Regex("""\d{1,3}\.\d{1,3}\.\d{1,3}""")
    private val FILE = Regex("""[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\.apk""")

    /** Ed25519, the same key as TR_UPDATE_PUBLIC_KEY_B64 in shared/update_trust.h. */
    const val PUBLIC_KEY = BuildConfig.UPDATE_KEY
    private val SIGNATURE = Regex(""","signature":"([A-Za-z0-9+/]{86}==)"\}\s*$""")

    /** latest.json ends with its own signature over every byte before it. */
    fun isSigned(manifest: String, publicKey: String = PUBLIC_KEY): Boolean {
        val end = SIGNATURE.find(manifest) ?: return false
        val decoder = Base64.getDecoder()
        return Ed25519.verify(decoder.decode(publicKey), manifest.substring(0, end.range.first).toByteArray(), decoder.decode(end.groupValues[1]))
    }

    /** The newer release named by latest.json; null when up to date, malformed or hosted elsewhere. */
    fun newer(manifest: String, current: String, language: String = "en", kind: String = BuildConfig.UPDATE_ENTRY): Release? = runCatching {
        val json = JSONObject(manifest)
        val entry = json.getJSONObject("platforms").getJSONObject(kind)
        val version = entry.getString("version").removePrefix("v")
        val url = entry.getJSONArray("urls").getString(0)
        val sha256 = entry.getString("sha256").lowercase()
        val fine = VERSION.matches(version) && SHA256.matches(sha256) &&
            url.startsWith(DOWNLOADS) && FILE.matches(url.removePrefix(DOWNLOADS))
        val notes = json.optJSONObject("notesI18n")?.optString(language)?.ifBlank { null } ?: json.optString("notes")
        Release(version, url, sha256, plain(notes)).takeIf { fine && isNewer(version, current) }
    }.getOrNull()

    /** Release notes are written in Markdown; a sheet shows them as text. */
    private fun plain(notes: String) = notes.take(4_000).lines().joinToString("\n") { line ->
        line.filterNot { it.isISOControl() }.trimEnd().replace(Regex("^#+ "), "").replace(Regex("^( *)[-*] "), "$1• ").replace("**", "").replace("`", "")
    }.trim()

    fun isNewer(candidate: String, current: String): Boolean {
        val a = candidate.split('.').map(String::toInt)
        val b = current.split('.').map(String::toInt)
        return a.zip(b).firstOrNull { it.first != it.second }?.let { it.first > it.second } ?: false
    }

    /** Writes [input] to [target] and keeps the file only when its SHA-256 matches. */
    fun save(input: InputStream, target: File, sha256: String, progress: (Long) -> Unit = {}) {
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
                    progress(total)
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
