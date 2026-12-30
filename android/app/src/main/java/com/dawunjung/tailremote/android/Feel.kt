package com.dawunjung.tailremote.android

import android.animation.ObjectAnimator
import android.animation.ValueAnimator
import android.annotation.SuppressLint
import android.content.Context
import android.os.Build
import android.os.SystemClock
import android.util.AttributeSet
import android.view.HapticFeedbackConstants
import android.view.MotionEvent
import android.view.View

// How the app reacts to a hand. Values and rules from Orca Mobile (MIT, see THIRD_PARTY_NOTICES.md).

/** One buzz per meaningful event, never for an ordinary tap. A long press already buzzes by itself. */
enum class Buzz(private val modern: Int, private val old: Int) {
    PICK(HapticFeedbackConstants.CLOCK_TICK, HapticFeedbackConstants.CLOCK_TICK),
    DROP(HapticFeedbackConstants.CONTEXT_CLICK, HapticFeedbackConstants.CONTEXT_CLICK),
    DONE(HapticFeedbackConstants.CONFIRM, HapticFeedbackConstants.CONTEXT_CLICK),
    FAILED(HapticFeedbackConstants.REJECT, HapticFeedbackConstants.LONG_PRESS);

    fun on(view: View) {
        view.performHapticFeedback(if (Build.VERSION.SDK_INT >= 30) modern else old)
    }
}

/** The second half of a double tap must not press what has just appeared, or was just uncovered, under the finger. */
object TapGuard {
    private const val SECOND_TAP = 400L
    private var until = 0L
    private var swallowing = false

    fun arm() {
        until = SystemClock.uptimeMillis() + SECOND_TAP
    }

    fun swallows(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) swallowing = event.eventTime < until
        return swallowing
    }
}

/** A tap presses once; holding keeps pressing. */
@SuppressLint("ClickableViewAccessibility") // The touches still reach the click listener.
fun View.repeatWhileHeld(press: () -> Unit) {
    val again = object : Runnable {
        override fun run() {
            press()
            postDelayed(this, 45)
        }
    }
    setOnClickListener { press() }
    setOnLongClickListener { again.run(); true }
    setOnTouchListener { _, event ->
        if (event.actionMasked == MotionEvent.ACTION_UP || event.actionMasked == MotionEvent.ACTION_CANCEL) removeCallbacks(again)
        false
    }
    addOnAttachStateChangeListener(object : View.OnAttachStateChangeListener {
        override fun onViewAttachedToWindow(view: View) = Unit
        override fun onViewDetachedFromWindow(view: View) { removeCallbacks(again) }
    })
}

/** Stands where text is about to appear. Still when the person turned animations off. */
class SkeletonView(context: Context, attrs: AttributeSet?) : View(context, attrs) {
    private val pulse = ObjectAnimator.ofFloat(this, ALPHA, 1f, 0.3f).apply {
        duration = 1500
        repeatMode = ValueAnimator.REVERSE
        repeatCount = ValueAnimator.INFINITE
    }

    init {
        setBackgroundResource(R.drawable.skeleton)
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        if (ValueAnimator.areAnimatorsEnabled()) pulse.start()
    }

    override fun onDetachedFromWindow() {
        pulse.cancel()
        super.onDetachedFromWindow()
    }
}
