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
 * One finger on the phone's screen, led by a remote mouse or finger. Android only takes finished strokes, so a
 * finger that stays down is a chain of short ones: each follows the last where it ended, as soon as that is done.
 * Main thread only. ponytail: one finger, so no pinch; a second stroke in the same chain would add it.
 */
class PhoneGestures(private val service: AccessibilityService) {
    private class Step(val kind: Kind, val x: Float = 0f, val y: Float = 0f)
    private enum class Kind { DOWN, MOVE, UP }

    private val main = Handler(Looper.getMainLooper())
    private val steps = ArrayDeque<Step>()
    private var stroke: StrokeDescription? = null
    private var at = PointF()
    private var busy = false
    private var down = false
    private var lifted = 0L

    fun down(x: Float, y: Float) {
        main.removeCallbacks(lift)
        if (down) return
        down = true
        add(Step(Kind.DOWN, x, y))
    }

    fun move(x: Float, y: Float) { if (down) add(Step(Kind.MOVE, x, y)) }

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

    /** The viewer is gone: nothing may stay pressed. */
    fun release() {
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
            // Two taps without a pause in between are no double tap to Android.
            val pause = (lifted + TAP_PAUSE - SystemClock.uptimeMillis()).coerceIn(0, TAP_PAUSE)
            return send(StrokeDescription(Path().apply { moveTo(at.x, at.y) }, pause, 1, true))
        }
        if (steps.isEmpty()) return
        val before = at
        val way = Path().apply { moveTo(at.x, at.y) }
        var time = 1L
        while (steps.firstOrNull()?.kind == Kind.MOVE) steps.removeFirst().let { at = PointF(it.x, it.y); way.lineTo(at.x, at.y); time = STEP }
        val ends = steps.firstOrNull()?.kind == Kind.UP
        if (ends) steps.removeFirst()
        // A move to where the finger is makes no event, and Android calls that cancelled: the lift would be lost.
        else if (at == before) return
        send(from.continueStroke(way, 0, time, !ends))
    }

    private fun send(next: StrokeDescription) {
        busy = true
        stroke = next
        val sent = service.dispatchGesture(GestureDescription.Builder().addStroke(next).build(), object : AccessibilityService.GestureResultCallback() {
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
            lifted = SystemClock.uptimeMillis()
        }
        next()
    }

    private companion object {
        const val STEP = 16L
        const val HOLD = 700L
        const val WHEEL_REST = 120L
        const val TAP_PAUSE = 50L
    }
}
