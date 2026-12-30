package com.dawunjung.tailremote.android

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import java.io.File

/** The last picture of each computer, in the app's own cache and nowhere else. */
class Thumbnails(context: Context) {
    private val folder = File(context.cacheDir, "screens")

    // Host names are checked to be letters, digits, dots and dashes.
    private fun file(address: HostAddress) = File(folder, "${address.host}_${address.port}.jpg")

    fun save(address: HostAddress, jpeg: ByteArray) {
        folder.mkdirs()
        file(address).writeBytes(jpeg)
    }

    fun load(address: HostAddress): Bitmap? = BitmapFactory.decodeFile(file(address).path)

    fun remove(address: HostAddress) = file(address).delete()

    fun clear() = folder.deleteRecursively()
}
