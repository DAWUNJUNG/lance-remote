package com.dawunjung.tailremote.android

import android.accessibilityservice.AccessibilityService
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Rect
import android.hardware.display.VirtualDisplay
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaFormat
import android.media.projection.MediaProjection
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Display
import android.view.Surface
import androidx.annotation.RequiresApi
import java.nio.ByteBuffer
import java.util.concurrent.Executor

/** What the encoder gets: even sides within what the viewer and the encoder take, in the screen's own shape. */
data class PictureSize(val width: Int, val height: Int) {
    companion object {
        fun fit(screenWidth: Int, screenHeight: Int, maxWidth: Int, maxHeight: Int, supported: (Int, Int) -> Boolean): PictureSize {
            // The viewer names a box for the shape it saw last; the phone may have been turned since.
            val long = maxOf(maxWidth, maxHeight)
            val short = minOf(maxWidth, maxHeight)
            var scale = minOf(1.0, long.toDouble() / maxOf(screenWidth, screenHeight), short.toDouble() / minOf(screenWidth, screenHeight))
            while (true) {
                val size = PictureSize((screenWidth * scale / 2).toInt().coerceAtLeast(8) * 2, (screenHeight * scale / 2).toInt().coerceAtLeast(8) * 2)
                if (supported(size.width, size.height) || scale < 0.2) return size
                scale *= 0.9
            }
        }
    }
}

/**
 * The phone's screen as H.264. Smooth from a screen sharing the person allowed, else from the accessibility
 * service's screenshots, about three a second: those also work on the lock screen, where Android ends any
 * sharing. Both go through the same encoder, so a viewer never notices the change. Everything runs on one thread.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
class PhonePicture(private val service: AccessibilityService, private val screen: () -> Rect, private val sharingChanged: (Boolean) -> Unit) {
    interface Sink { fun frame(buffer: ByteBuffer, offset: Int, size: Int, ptsUs: Long, key: Boolean) }

    private val thread = HandlerThread("phone-picture").apply { start() }
    private val handler = Handler(thread.looper)
    private val executor = Executor { handler.post(it) }

    private var sink: Sink? = null
    private var fps = 60
    private var bitrate = START_BITRATE
    private var limit = Pair(4096, 4096)
    private var encoder: MediaCodec? = null
    private var input: Surface? = null
    private var size = PictureSize(0, 0)
    private var format = ByteArray(0)
    private var joined = ByteBuffer.allocateDirect(0)
    private var projection: MediaProjection? = null
    private var mirror: VirtualDisplay? = null
    private var last: Bitmap? = null
    private var lastFrame = 0L

    /** Starts, or restarts for another viewer. */
    fun start(to: Sink, fps: Int, maxWidth: Int, maxHeight: Int) = post {
        sink = to
        this.fps = fps
        limit = Pair(maxWidth, maxHeight)
        bitrate = START_BITRATE
        handler.removeCallbacks(endSharing)
        open()
    }

    /** The viewer wants it larger, smaller or calmer. */
    fun adjust(fps: Int, maxWidth: Int?, maxHeight: Int?) = post {
        val before = this.fps
        this.fps = fps
        if (maxWidth != null && maxHeight != null) limit = Pair(maxWidth, maxHeight)
        if (encoder != null && (fps != before || fitting() != size)) open()
    }

    /** The viewer is gone. The permission for the smooth picture stays for [keepSharing] ms, in case it comes back. */
    fun stop(keepSharing: Long) = post {
        sink = null
        close()
        handler.removeCallbacks(endSharing)
        if (projection != null) handler.postDelayed(endSharing, keepSharing)
    }

    fun release() {
        post {
            sink = null
            close()
            projection?.stop()
            thread.quitSafely()
        }
    }

    fun share(given: MediaProjection) = post {
        projection?.stop()
        projection = given
        mirror = null
        given.registerCallback(object : MediaProjection.Callback() {
            // The lock screen came, or the person ended it on the phone: on with screenshots.
            override fun onStop() {
                if (projection !== given) return
                mirror?.release()
                mirror = null
                projection = null
                sharingChanged(false)
                if (sink != null) open()
            }
        }, handler)
        sharingChanged(true)
        if (sink != null) open() else handler.postDelayed(endSharing, KEEP_SHARING)
    }

    private val endSharing = Runnable { projection?.stop() }

    /** The phone was turned or folded. */
    fun screenChanged() = post { if (encoder != null && fitting() != size) open() }

    fun setBitrate(bps: Int) = post {
        bitrate = bps
        encoder?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_VIDEO_BITRATE, bps) })
    }

    fun keyframe() = post {
        encoder?.setParameters(Bundle().apply { putInt(MediaCodec.PARAMETER_KEY_REQUEST_SYNC_FRAME, 0) })
        // A still screen sends the encoder nothing, and without a picture there is no key frame either.
        if (mirror != null) mirror?.let { it.surface = null; it.surface = input } else last?.let(::draw)
    }

    private fun post(action: () -> Unit) {
        handler.post { runCatching(action).onFailure { Log.w(TAG, "picture", it) } }
    }

    private fun fitting(): PictureSize {
        val bounds = screen()
        return PictureSize.fit(bounds.width(), bounds.height(), limit.first, limit.second) { width, height -> ENCODER?.second?.isSizeSupported(width, height) != false }
    }

    private fun open() {
        close()
        size = fitting()
        val settings = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, size.width, size.height).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
            setInteger(MediaFormat.KEY_BITRATE_MODE, MediaCodecInfo.EncoderCapabilities.BITRATE_MODE_CBR)
            setInteger(MediaFormat.KEY_FRAME_RATE, fps)
            setFloat(MediaFormat.KEY_MAX_FPS_TO_ENCODER, fps.toFloat())
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 3600) // asked for when needed
            setInteger(MediaFormat.KEY_MAX_B_FRAMES, 0)
            setInteger(MediaFormat.KEY_LATENCY, 1)
            setInteger(MediaFormat.KEY_PRIORITY, 0)
            // Sharpens a screen that has stopped moving, and pushes out a frame the encoder holds back.
            setLong(MediaFormat.KEY_REPEAT_PREVIOUS_FRAME_AFTER, 100_000)
        }
        val made = ENCODER?.let { MediaCodec.createByCodecName(it.first) } ?: MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        made.setCallback(Output(), handler)
        made.configure(settings, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        input = made.createInputSurface()
        made.start()
        encoder = made
        val shared = projection
        if (shared == null) {
            handler.post(shoot)
            return
        }
        val density = service.resources.displayMetrics.densityDpi
        // One permission gives one display; it moves on to each new encoder.
        mirror?.let { it.resize(size.width, size.height, density); it.surface = input } ?: run {
            mirror = shared.createVirtualDisplay("Lance Version", size.width, size.height, density, 0, input, null, null)
        }
    }

    private fun close() {
        handler.removeCallbacks(shoot)
        mirror?.surface = null
        encoder?.let { runCatching { it.stop() }; it.release() }
        encoder = null
        input?.release()
        input = null
        last?.recycle()
        last = null
    }

    private inner class Output : MediaCodec.Callback() {
        override fun onInputBufferAvailable(codec: MediaCodec, index: Int) {}
        override fun onOutputFormatChanged(codec: MediaCodec, format: MediaFormat) {}

        override fun onError(codec: MediaCodec, error: MediaCodec.CodecException) {
            Log.w(TAG, "encoder", error)
            if (codec === encoder) handler.postDelayed({ if (codec === encoder) post(::open) }, 500)
        }

        override fun onOutputBufferAvailable(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
            // An encoder that just broke throws here; onError opens a new one.
            runCatching { pass(codec, index, info) }.onFailure { Log.w(TAG, "output", it) }
        }

        private fun pass(codec: MediaCodec, index: Int, info: MediaCodec.BufferInfo) {
            if (codec !== encoder) return
            val buffer = codec.getOutputBuffer(index)
            if (buffer != null && info.size > 0) {
                if (info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG != 0) {
                    format = ByteArray(info.size).also { buffer.position(info.offset); buffer.get(it) }
                } else {
                    val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                    lastFrame = System.nanoTime()
                    // Somebody who joins at a key frame needs the stream's parameters in front of it.
                    if (key && !startsWithParameters(buffer, info.offset, info.size)) {
                        val whole = format.size + info.size
                        if (joined.capacity() < whole) joined = ByteBuffer.allocateDirect(whole * 2)
                        joined.clear()
                        joined.put(format)
                        buffer.limit(info.offset + info.size).position(info.offset)
                        joined.put(buffer)
                        sink?.frame(joined, 0, whole, info.presentationTimeUs, true)
                    } else sink?.frame(buffer, info.offset, info.size, info.presentationTimeUs, key)
                }
            }
            codec.releaseOutputBuffer(index, false)
        }
    }

    private val shoot: Runnable = object : Runnable {
        override fun run() {
            if (encoder == null || projection != null) return
            service.takeScreenshot(Display.DEFAULT_DISPLAY, executor, object : AccessibilityService.TakeScreenshotCallback {
                override fun onSuccess(result: AccessibilityService.ScreenshotResult) {
                    val picture = result.hardwareBuffer.use { Bitmap.wrapHardwareBuffer(it, result.colorSpace) }
                    if (encoder == null || projection != null) return
                    if (picture == null) return again(SHOT_EVERY)
                    last?.recycle()
                    last = picture
                    runCatching { draw(picture) }.onFailure { Log.w(TAG, "draw", it) }
                    again(SHOT_EVERY)
                }
                // Too soon after the last one, most of the time.
                override fun onFailure(error: Int) = again(SHOT_RETRY)
            })
        }

        private fun again(after: Long) {
            handler.removeCallbacks(this)
            handler.postDelayed(this, after)
        }
    }

    private fun draw(picture: Bitmap) {
        val surface = input ?: return
        val canvas = surface.lockHardwareCanvas()
        try {
            canvas.drawColor(Color.BLACK)
            canvas.drawBitmap(picture, null, Rect(0, 0, size.width, size.height), SMOOTH)
        } finally {
            surface.unlockCanvasAndPost(canvas)
        }
    }

    companion object {
        private const val TAG = "PhonePicture"
        private const val START_BITRATE = 6_000_000
        private const val KEEP_SHARING = 60_000L // for a line that broke
        // Android refuses more than about three a second.
        private const val SHOT_EVERY = 340L
        private const val SHOT_RETRY = 60L
        private val SMOOTH = android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG)

        /** The hardware encoder where there is one. */
        private val ENCODER by lazy {
            MediaCodecList(MediaCodecList.REGULAR_CODECS).codecInfos
                .filter { it.isEncoder && !it.isAlias && MediaFormat.MIMETYPE_VIDEO_AVC in it.supportedTypes }
                .sortedByDescending { it.isHardwareAccelerated }
                .firstNotNullOfOrNull { info -> info.getCapabilitiesForType(MediaFormat.MIMETYPE_VIDEO_AVC).videoCapabilities?.let { info.name to it } }
        }

        /** Whether an Annex B picture begins with its parameter sets (NAL type 7). */
        fun startsWithParameters(buffer: ByteBuffer, offset: Int, size: Int): Boolean {
            val start = if (size > 4 && buffer.get(offset + 2).toInt() == 1) 3 else 4
            return size > start && buffer.get(offset + start).toInt() and 0x1f == 7
        }
    }
}
