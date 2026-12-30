package com.dawunjung.tailremote.android

import android.view.InputDevice
import android.view.MotionEvent
import android.view.View
import android.widget.ImageView

/**
 * Keeps an external mouse inside one screen. Android then reports only movement, so this follows the
 * position itself, passes ordinary mouse events to the page and draws the pointer the system has hidden.
 */
class MouseCapture(private val host: PaneLayout, private val pointer: ImageView, private val target: () -> View?) {
    private var x = 0f
    private var y = 0f
    private var waiting = false
    val active: Boolean get() = host.hasPointerCapture()

    init {
        host.onCapturedPointer = ::forward
    }

    fun start() {
        val view = target() ?: return
        x = view.width / 2f
        y = view.height / 2f
        waiting = !host.hasWindowFocus()
        if (!waiting) host.requestPointerCapture()
    }

    /** The menu this starts from still has the focus, and Android ignores a request made without it. */
    fun windowFocused() {
        if (waiting) host.requestPointerCapture()
        waiting = false
    }

    fun stop() {
        waiting = false
        host.releasePointerCapture()
    }

    fun changed(captured: Boolean) {
        pointer.visibility = if (captured) View.VISIBLE else View.GONE
        place()
    }

    private fun forward(event: MotionEvent): Boolean {
        val view = target() ?: return false
        var dx = event.x
        var dy = event.y
        for (index in 0 until event.historySize) {
            dx += event.getHistoricalX(index)
            dy += event.getHistoricalY(index)
        }
        val moves = event.actionMasked == MotionEvent.ACTION_MOVE || event.actionMasked == MotionEvent.ACTION_HOVER_MOVE
        if (moves) {
            x = (x + dx).coerceIn(0f, view.width - 1f)
            y = (y + dy).coerceIn(0f, view.height - 1f)
            place()
        }
        val copy = MotionEvent.obtain(event)
        copy.source = InputDevice.SOURCE_MOUSE
        copy.setLocation(x, y)
        if (moves && event.buttonState == 0) copy.action = MotionEvent.ACTION_HOVER_MOVE
        when (copy.actionMasked) {
            MotionEvent.ACTION_DOWN, MotionEvent.ACTION_UP, MotionEvent.ACTION_MOVE, MotionEvent.ACTION_CANCEL -> view.dispatchTouchEvent(copy)
            else -> view.dispatchGenericMotionEvent(copy)
        }
        copy.recycle()
        return true
    }

    private fun place() {
        val view = target() ?: return
        val at = IntArray(2).also(view::getLocationInWindow)
        val origin = IntArray(2).also((pointer.parent as View)::getLocationInWindow)
        pointer.translationX = at[0] - origin[0] + x
        pointer.translationY = at[1] - origin[1] + y
    }
}
