package com.dawunjung.tailremote.android

import android.content.ContentValues
import android.content.Context
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.provider.OpenableColumns
import android.webkit.URLUtil
import androidx.core.net.toUri
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.util.UUID
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

object Transfers {
    /** Computers a file is on its way to or from. Main thread only. */
    val running = ArrayList<HostAddress>()

    private suspend fun <T> during(address: HostAddress, work: suspend CoroutineScope.() -> T): T {
        running += address
        try {
            return withContext(Dispatchers.IO, work)
        } finally {
            running -= address
        }
    }

    /** Name for a file offered by the computer: a plain name, never a path. */
    fun fileName(url: String, disposition: String?, mimeType: String?): String {
        val encoded = disposition?.let { Regex("""filename\*\s*=\s*UTF-8''([^;]+)""", RegexOption.IGNORE_CASE).find(it) }?.groupValues?.get(1)
        val name = encoded?.let { runCatching { java.net.URLDecoder.decode(it.replace("+", "%2B"), "UTF-8") }.getOrNull() }
            ?: URLUtil.guessFileName(url, disposition, mimeType)
        return cleanFileName(name)
    }

    fun cleanFileName(name: String): String = name.substringAfterLast('/').substringAfterLast('\\')
        .filterNot { it.isISOControl() || it in "\"*:<>?|" || Character.getType(it) == Character.FORMAT.toInt() }
        .trim().trimStart('.').takeLast(150).ifEmpty { "download" }

    /** Saves to the phone's Downloads and returns where. */
    suspend fun download(context: Context, address: HostAddress, url: String, name: String, mimeType: String?): Uri = during(address) {
        val connection = HostClient.open(url, 30_000)
        try {
            HostClient.addCookies(connection, address)
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val size = connection.contentLengthLong
            connection.inputStream.use { save(context, it, size, name, mimeType) }
        } finally {
            connection.disconnect()
        }
    }

    private fun save(context: Context, input: InputStream, size: Long, name: String, mimeType: String?): Uri {
        if (Build.VERSION.SDK_INT < 29) {
            @Suppress("DEPRECATION")
            val folder = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS).apply { mkdirs() }
            val base = name.substringBeforeLast('.')
            val extension = name.removePrefix(base)
            val file = generateSequence(0) { it + 1 }.map { File(folder, if (it == 0) name else "$base ($it)$extension") }.first { !it.exists() }
            runCatching { file.outputStream().use { copy(input, it, size) } }.onFailure { file.delete(); throw it }
            return file.toUri()
        }
        val resolver = context.contentResolver
        val values = ContentValues().apply {
            put(MediaStore.MediaColumns.DISPLAY_NAME, name)
            if (!mimeType.isNullOrEmpty()) put(MediaStore.MediaColumns.MIME_TYPE, mimeType)
            put(MediaStore.MediaColumns.IS_PENDING, 1)
        }
        val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values) ?: throw IOException("no Downloads folder")
        try {
            resolver.openOutputStream(uri)!!.use { copy(input, it, size) }
            resolver.update(uri, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
        } catch (error: Throwable) {
            resolver.delete(uri, null, null)
            throw error
        }
        return uri
    }

    private fun copy(input: InputStream, output: java.io.OutputStream, size: Long) {
        val copied = input.copyTo(output, 64 * 1024)
        if (size >= 0 && copied != size) throw IOException("the file is incomplete")
    }

    suspend fun upload(context: Context, address: HostAddress, file: Uri, transferId: String = UUID.randomUUID().toString()) = during(address) {
        val (name, size) = describe(context, file)
        if (size >= 0) {
            context.contentResolver.openInputStream(file)!!.use { HostClient.upload(address, name, size, transferId, it) }
        } else {
            // Some providers do not know the length, which the request needs up front.
            val copy = File.createTempFile("upload", null, context.cacheDir)
            try {
                context.contentResolver.openInputStream(file)!!.use { input -> copy.outputStream().use { input.copyTo(it) } }
                copy.inputStream().use { HostClient.upload(address, name, copy.length(), transferId, it) }
            } finally {
                copy.delete()
            }
        }
    }

    fun describe(context: Context, file: Uri): Pair<String, Long> {
        var name = file.lastPathSegment ?: "file"
        var size = -1L
        context.contentResolver.query(file, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use { row ->
            if (row.moveToFirst()) {
                row.getString(0)?.let { name = it }
                if (!row.isNull(1)) size = row.getLong(1)
            }
        }
        return cleanFileName(name) to size
    }
}
