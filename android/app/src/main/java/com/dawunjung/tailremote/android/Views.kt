package com.dawunjung.tailremote.android

import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.InsetDrawable
import android.util.AttributeSet
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.ViewGroup
import android.widget.LinearLayout
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.coordinatorlayout.widget.CoordinatorLayout
import androidx.core.view.ViewCompat
import androidx.core.view.isVisible

fun View.dp(value: Int): Int = (value * resources.displayMetrics.density).toInt()

/** Drawn [margin] lower at the top and bottom than the finger may aim. */
fun View.slim(margin: Int) {
    val side = paddingLeft
    background = InsetDrawable(background, 0, dp(margin), 0, dp(margin))
    setPadding(side, 0, side, 0)
}

/** Sees keys before the phone's keyboard app, which would turn a real keyboard's letters into its own text. */
class KeyRoot(context: Context, attrs: AttributeSet?) : CoordinatorLayout(context, attrs) {
    var onKey: (KeyEvent) -> Boolean = { false }

    override fun dispatchKeyEventPreIme(event: KeyEvent) = onKey(event) || super.dispatchKeyEventPreIme(event)
}

/** A column that stays readable on tablets: never wider than 640dp, centred. */
class ReadableColumn(context: Context, attrs: AttributeSet?) : LinearLayout(context, attrs) {
    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val side = ((MeasureSpec.getSize(widthMeasureSpec) - dp(640)) / 2).coerceAtLeast(dp(16))
        if (paddingLeft != side) setPadding(side, paddingTop, side, paddingBottom)
        super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    }
}

/**
 * Lays the visible screens out in panes. All screens stay children of this view and are only moved or
 * hidden, because taking a WebView out of the window would interrupt its picture.
 */
class PaneLayout(context: Context, attrs: AttributeSet?) : ViewGroup(context, attrs) {
    var onPaneTouched: (Int) -> Unit = {}
    /** Asked before the focused page: a page that holds the focus would keep the captured mouse to itself. */
    var onCapturedPointer: (MotionEvent) -> Boolean = { false }
    /** Android lets an app without system bars keep its edges to itself. */
    var fullscreen = false
    private var panes: List<View> = emptyList()
    private var active = 0
    private val border = Paint().apply {
        color = context.getColor(R.color.stage_active)
        style = Paint.Style.STROKE
        strokeWidth = dp(2).toFloat()
    }

    override fun dispatchCapturedPointerEvent(event: MotionEvent) = onCapturedPointer(event) || super.dispatchCapturedPointerEvent(event)

    fun show(views: List<View>, activePane: Int) {
        panes = views
        active = activePane
        for (view in views) if (view.parent == null) addView(view)
        for (index in childCount - 1 downTo 0) getChildAt(index).let { it.isVisible = it in views }
        requestLayout()
        invalidate()
    }

    private fun boxes(width: Int, height: Int) = Workspace.boxes(panes.size.coerceAtLeast(1), width, height, dp(3))

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(width, height)
        boxes(width, height).zip(panes) { box, view ->
            view.measure(MeasureSpec.makeMeasureSpec(box.width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(box.height, MeasureSpec.EXACTLY))
        }
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        boxes(width, height).zip(panes) { box, view -> view.layout(box.left, box.top, box.left + box.width, box.top + box.height) }
        // Moving the pointer along an edge must not go back. Android allows 200 dp of each: where the thumb
        // is, above the viewer's own buttons.
        val band = if (fullscreen) height else minOf(height, dp(200))
        val bottom = height - minOf(dp(100), (height - band) / 2)
        ViewCompat.setSystemGestureExclusionRects(this, listOf(Rect(0, bottom - band, width, bottom)))
    }

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        val view = panes.getOrNull(active) ?: return
        if (panes.size > 1) canvas.drawRect(view.left + 1f, view.top + 1f, view.right - 1f, view.bottom - 1f, border)
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked == MotionEvent.ACTION_DOWN) {
            val pane = panes.indexOfFirst { event.x.toInt() in it.left until it.right && event.y.toInt() in it.top until it.bottom }
            if (pane >= 0 && pane != active) onPaneTouched(pane)
        }
        return super.dispatchTouchEvent(event)
    }
}

/**
 * Edge to edge, also after a theme or language change: Android 15 keeps the window across `recreate()` and
 * then pads its content for the system bars again, which would leave them white around a dark session.
 */
fun ComponentActivity.fillWindow() {
    // Without a scrim: before Android 10 it would stay light under the light icons of a session.
    enableEdgeToEdge(navigationBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT))
    var view = findViewById<View>(android.R.id.content)
    while (view !== window.decorView) {
        view.fitsSystemWindows = false
        view = view.parent as View
    }
}
