package com.dawunjung.tailremote.android

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.accessibilityservice.GestureDescription.StrokeDescription
import android.graphics.Path
import android.graphics.PointF
import android.os.Handler
import android.os.Looper
import android.os.SystemClock

/**
 * One finger on the phone's screen, led by a remote mouse or finger, or two that spread and close. Android only
 * takes finished strokes, so a finger that stays down is a chain of short ones: each follows the last where it
 * ended, as soon as that is done. Main thread only.
 */
class PhoneGestures(private val service: AccessibilityService) {
    /** [apart] is how far a second finger is below the first; without one it is 0. */
    private class Step(val kind: Kind, val x: Float = 0f, val y: Float = 0f, val apart: Float = 0f)
    private enum class Kind { DOWN, MOVE, UP }

    private val main = Handler(Looper.getMainLooper())
    private val steps = ArrayDeque<Step>()
    private var stroke: StrokeDescription? = null
    private var second: StrokeDescription? = null
    private var at = PointF()
    private var apart = 0f
    private var busy = false
    private var down = false
    private var lifted = 0L

    fun down(x: Float, y: Float) {
        main.removeCallbacks(lift)
        endPinch()
        if (down) return
        down = true
        add(Step(Kind.DOWN, x, y))
    }

    // The mouse that pinches may still tremble, and has no say in where the two fingers are.
    fun move(x: Float, y: Float) { if (down && pinch == null) add(Step(Kind.MOVE, x, y)) }

    fun up() {
        main.removeCallbacks(lift)
        if (!down) return
        down = false
        add(Step(Kind.UP))
    }

    fun hold(x: Float, y: Float) {
        down(x, y)
        main.postDelayed(lift, HOLD)
    }

    private val lift = Runnable { up() }

    // A wheel drags the page under a finger that lifts once the wheel rests.
    private var wheel: PointF? = null
    private val wheelRests = Runnable { wheel = null; up() }

    /** [dx] and [dy] in pixels of this screen, as a page would scroll. */
    fun scroll(x: Float, y: Float, dx: Float, dy: Float, width: Float, height: Float) {
        main.removeCallbacks(wheelRests)
        val finger = wheel ?: if (down) return else PointF(x.coerceIn(width * 0.05f, width * 0.95f), y.coerceIn(height * 0.1f, height * 0.9f)).also { down(it.x, it.y) }
        val to = PointF(finger.x - dx, finger.y - dy)
        // At the edge of the screen it lifts, and the next turn of the wheel starts afresh.
        if (to.x !in width * 0.02f..width * 0.98f || to.y !in height * 0.06f..height * 0.94f) return wheelRests.run()
        wheel = to
        move(to.x, to.y)
        main.postDelayed(wheelRests, WHEEL_REST)
    }

    private var pinch: Pinch? = null
    private val pinchRests = Runnable { endPinch() }

    /** The page under two fingers becomes [times] as large around a point. They lift with [endPinch], or once they rest. */
    fun pinch(x: Float, y: Float, times: Float, height: Float) {
        main.removeCallbacks(pinchRests)
        main.postDelayed(pinchRests, PINCH_REST)
        val now = pinch?.takeIf { it.grow(times) }
        if (now != null) return add(Step(Kind.MOVE, now.x, now.top, now.span))
        // At the edge of the screen they lift, and take hold of it afresh.
        if (pinch != null) { pinch = null; down = false; add(Step(Kind.UP)) }
        if (down) { if (wheel == null) return; wheelRests.run() }
        val fresh = Pinch(x, y, times > 1, height, service.resources.displayMetrics.density)
        pinch = fresh
        down = true
        add(Step(Kind.DOWN, fresh.x, fresh.top, fresh.span))
        fresh.loosen()
        add(Step(Kind.MOVE, fresh.x, fresh.top, fresh.span))
        if (fresh.grow(times)) add(Step(Kind.MOVE, fresh.x, fresh.top, fresh.span))
    }

    fun endPinch() {
        main.removeCallbacks(pinchRests)
        if (pinch == null) return
        pinch = null
        down = false
        add(Step(Kind.UP))
    }

    /** The viewer is gone: nothing may stay pressed. */
    fun release() {
        endPinch()
        main.removeCallbacks(wheelRests)
        wheel = null
        up()
    }

    private fun add(step: Step) {
        // A phone that cannot keep up forgets the way, never the start or the end.
        if (steps.size >= 200 && step.kind == Kind.MOVE) return
        steps += step
        next()
    }

    private fun next() {
        if (busy) return
        val from = stroke
        if (from == null) {
            // What is left of a finger that Android refused.
            while (steps.isNotEmpty() && steps.first().kind != Kind.DOWN) steps.removeFirst()
            val start = steps.removeFirstOrNull() ?: return
            at = PointF(start.x, start.y)
            apart = start.apart
            // Two taps without a pause in between are no double tap to Android.
            val pause = (lifted + TAP_PAUSE - SystemClock.uptimeMillis()).coerceIn(0, TAP_PAUSE)
            fun touch(below: Float) = StrokeDescription(Path().apply { moveTo(at.x, at.y + below) }, pause, 1, true)
            return send(touch(0f), if (apart > 0) touch(apart) else null)
        }
        if (steps.isEmpty()) return
        val before = at
        val apartBefore = apart
        val way = Path().apply { moveTo(at.x, at.y) }
        val other = Path().apply { moveTo(at.x, at.y + apart) }
        var time = 1L
        while (steps.firstOrNull()?.kind == Kind.MOVE) steps.removeFirst().let {
            at = PointF(it.x, it.y)
            if (apart > 0) apart = it.apart
            way.lineTo(at.x, at.y)
            other.lineTo(at.x, at.y + apart)
            time = STEP
        }
        val ends = steps.firstOrNull()?.kind == Kind.UP
        if (ends) steps.removeFirst()
        // A move to where the finger is makes no event, and Android calls that cancelled: the lift would be lost.
        else if (at == before && apart == apartBefore) return
        send(from.continueStroke(way, 0, time, !ends), second?.continueStroke(other, 0, time, !ends))
    }

    private fun send(next: StrokeDescription, other: StrokeDescription?) {
        busy = true
        stroke = next
        second = other
        val both = GestureDescription.Builder().addStroke(next).apply { other?.let(::addStroke) }.build()
        val sent = service.dispatchGesture(both, object : AccessibilityService.GestureResultCallback() {
            override fun onCompleted(gesture: GestureDescription) = done(next.willContinue())
            // Somebody touched the phone itself, which goes first.
            override fun onCancelled(gesture: GestureDescription) = done(false)
        }, main)
        if (!sent) main.post { done(false) }
    }

    private fun done(goesOn: Boolean) {
        busy = false
        if (!goesOn) {
            stroke = null
            second = null
            lifted = SystemClock.uptimeMillis()
        }
        next()
    }

    private companion object {
        const val STEP = 16L
        const val HOLD = 700L
        const val WHEEL_REST = 120L
        const val PINCH_REST = 400L
        const val TAP_PAUSE = 50L
    }
}

/**
 * Where two fingers are, one above the other, for a page to grow or shrink around a point. Android counts them only
 * from [LEAST] apart, so they start close to grow and wide to shrink.
 */
class Pinch(val x: Float, y: Float, private val grows: Boolean, height: Float, density: Float) {
    private val least = minOf(LEAST * density, height * 0.5f)
    // A finger that starts at the very top pulls down the notifications, one at the bottom leaves the app.
    private val high = height * 0.11f
    private val low = height * 0.89f
    private val slop = SLOP * density
    // Near an edge there is no room to spread, so the fingers keep some way off it.
    private val middle = y.coerceIn(high + least * 0.9f, low - least * 0.9f)
    private val most = 2 * minOf(middle - high, low - middle)
    var span = if (grows) least else most
        private set
    val top get() = middle - span / 2

    /** Android takes the first bit of the way for a tremble and only counts from there. */
    fun loosen() { span += if (grows) slop else -slop }

    /** False when the screen has no more room for that: the fingers have to lift and start afresh. */
    fun grow(times: Float): Boolean {
        val next = span * times
        // A single step larger than the screen takes what there is.
        if (next > most && span >= most * 0.98f || next < least && span <= least * 1.02f) return false
        span = next.coerceIn(least, most)
        return true
    }

    private companion object {
        const val LEAST = 180f
        const val SLOP = 17f
    }
}
