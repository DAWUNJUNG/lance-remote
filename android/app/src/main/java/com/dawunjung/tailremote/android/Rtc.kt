package com.dawunjung.tailremote.android

import java.nio.ByteBuffer

/**
 * One viewer on tailrtc, the same engine the computers use. Callbacks come on the engine's thread and may
 * only post: [close] waits for that thread.
 */
class Rtc(maxBitrate: Int, tailscaleOnly: Boolean, private val listener: Listener) : AutoCloseable {
    interface Listener {
        fun onConnected()
        fun onDisconnected()
        /** Nothing came for some seconds: let go of what is held down. */
        fun onSilent()
        fun onKeyframeWanted()
        fun onBitrate(bps: Int)
        fun onInputOpen()
        fun onInput(data: ByteArray)
    }

    @Volatile private var handle = create(maxBitrate, tailscaleOnly)

    init {
        check(handle != 0L) { "no UDP socket" }
    }

    @Synchronized fun answer(offer: String, addresses: List<String>): String? = if (handle == 0L) null else offer(handle, offer, addresses.toTypedArray())
    @Synchronized fun sendVideo(buffer: ByteBuffer, offset: Int, size: Int, ptsUs: Long, key: Boolean) = handle != 0L && video(handle, buffer, offset, size, ptsUs, key)
    @Synchronized fun sendText(text: String) = handle != 0L && send(handle, text.toByteArray(), false)
    @Synchronized fun sendBinary(data: ByteArray) = handle != 0L && send(handle, data, true)

    @Synchronized override fun close() {
        if (handle != 0L) destroy(handle)
        handle = 0
    }

    /** Called from rtc_jni.c. */
    private fun onEvent(what: Int, value: Long) = when (what) {
        // Without the lock: close() holds that while it waits for this thread, and the handle is good until this returns.
        0 -> { clock(handle, System.nanoTime()); listener.onConnected() }
        1 -> listener.onDisconnected()
        2 -> listener.onSilent()
        3 -> listener.onKeyframeWanted()
        4 -> listener.onBitrate(value.toInt())
        else -> listener.onInputOpen()
    }

    private fun onMessage(data: ByteArray) = listener.onInput(data)

    private external fun create(maxBitrate: Int, tailscaleOnly: Boolean): Long
    private external fun offer(handle: Long, sdp: String, addresses: Array<String>): String?
    private external fun video(handle: Long, buffer: ByteBuffer, offset: Int, size: Int, ptsUs: Long, key: Boolean): Boolean
    private external fun send(handle: Long, data: ByteArray, binary: Boolean): Boolean
    private external fun clock(handle: Long, ns: Long)
    private external fun destroy(handle: Long)

    private companion object {
        init { System.loadLibrary("phonehost") }
    }
}
