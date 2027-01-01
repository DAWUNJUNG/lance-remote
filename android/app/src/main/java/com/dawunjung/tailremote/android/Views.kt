package com.dawunjung.tailremote.android

import android.annotation.SuppressLint
import android.content.ClipData
import android.content.Context
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Rect
import android.graphics.drawable.InsetDrawable
import android.util.AttributeSet
import android.view.DragEvent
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
import kotlin.math.abs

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

/** What a drag inside this app carries. */
class Dragged(val what: Any)

/** A long press picks this view up; [PaneLayout] takes it. */
fun View.dragsOnLongPress(what: Any) = setOnLongClickListener { startDragAndDrop(ClipData.newPlainText("", ""), View.DragShadowBuilder(it), Dragged(what), 0) }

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
    /** The line with this path was moved so that the first part has that share. */
    var onShare: (path: String, share: Float) -> Unit = { _, _ -> }
    /** Something was dropped on a pane, or on everything when null, at that side or in the middle. */
    var onDropped: (what: Any, pane: Int?, side: Side?) -> Unit = { _, _, _ -> }
    /** May what is dragged have a place of its own? Otherwise it only changes places. */
    var mayAdd: (what: Any) -> Boolean = { true }
    private var panes: List<View> = emptyList()
    private var arrangement: Part = Pane(0)
    private var active = 0
    private val gap = dp(6)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val border = Paint().apply {
        color = context.getColor(R.color.stage_active)
        style = Paint.Style.STROKE
        strokeWidth = dp(2).toFloat()
    }

    override fun dispatchCapturedPointerEvent(event: MotionEvent) = onCapturedPointer(event) || super.dispatchCapturedPointerEvent(event)

    fun show(views: List<View>, activePane: Int, how: Part = Arrangement.even(views.size)) {
        panes = views
        active = activePane
        arrangement = how
        for (view in views) if (view.parent == null) addView(view)
        for (index in childCount - 1 downTo 0) getChildAt(index).let { it.isVisible = it in views }
        requestLayout()
        invalidate()
    }

    private fun places(width: Int = this.width, height: Int = this.height) = Arrangement.places(arrangement, width, height, gap)

    override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
        val width = MeasureSpec.getSize(widthMeasureSpec)
        val height = MeasureSpec.getSize(heightMeasureSpec)
        setMeasuredDimension(width, height)
        for ((pane, box) in places(width, height).panes)
            panes.getOrNull(pane)?.measure(MeasureSpec.makeMeasureSpec(box.width, MeasureSpec.EXACTLY), MeasureSpec.makeMeasureSpec(box.height, MeasureSpec.EXACTLY))
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        for ((pane, box) in places().panes) panes.getOrNull(pane)?.layout(box.left, box.top, box.right, box.bottom)
        // Moving the pointer along an edge must not go back. Android allows 200 dp of each: where the thumb
        // is, above the viewer's own buttons.
        val band = if (fullscreen) height else minOf(height, dp(200))
        val bottom = height - minOf(dp(100), (height - band) / 2)
        ViewCompat.setSystemGestureExclusionRects(this, listOf(Rect(0, bottom - band, width, bottom)))
    }

    override fun dispatchDraw(canvas: Canvas) {
        super.dispatchDraw(canvas)
        if (panes.size > 1) panes.getOrNull(active)?.let { view -> canvas.drawRect(view.left + 1f, view.top + 1f, view.right - 1f, view.bottom - 1f, border) }
        for (line in places().lines) {
            fill.color = context.getColor(if (line.path == held?.path) R.color.stage_active else R.color.on_stage)
            fill.alpha = if (line.path == held?.path) 255 else 170
            val (x, y) = line.box.run { left + width / 2f to top + height / 2f }
            val (across, along) = dp(2).toFloat() to dp(22).toFloat()
            if (line.beside) canvas.drawRoundRect(x - across, y - along, x + across, y + along, across, across, fill)
            else canvas.drawRoundRect(x - along, y - across, x + along, y + across, across, across, fill)
        }
        aim?.let { (pane, side) ->
            val box = areaOf(pane, side) ?: return@let
            fill.color = context.getColor(R.color.stage_active)
            fill.alpha = 110
            canvas.drawRoundRect(box.left + 2f, box.top + 2f, box.right - 2f, box.bottom - 2f, dp(8).toFloat(), dp(8).toFloat(), fill)
        }
    }

    // --- The lines between the panes ---------------------------------------------------------------------

    private var held: Arrangement.Line? = null
    private var grip = 0f

    /** Only its handle in the middle: everything beside it belongs to the pictures. */
    private fun lineAt(x: Float, y: Float) = places().lines.firstOrNull { line ->
        val (across, along) = if (line.beside) x - line.box.left - gap / 2f to y - line.box.top - line.box.height / 2f else y - line.box.top - gap / 2f to x - line.box.left - line.box.width / 2f
        abs(across) <= dp(14) && abs(along) <= dp(36)
    }

    override fun onInterceptTouchEvent(event: MotionEvent): Boolean {
        if (event.actionMasked != MotionEvent.ACTION_DOWN) return held != null
        held = lineAt(event.x, event.y)?.also {
            grip = if (it.beside) event.x - it.box.left else event.y - it.box.top
            parent.requestDisallowInterceptTouchEvent(true)
            invalidate()
        }
        return held != null
    }

    @SuppressLint("ClickableViewAccessibility") // The same arrangements are in the menu.
    override fun onTouchEvent(event: MotionEvent): Boolean {
        val line = held ?: return super.onTouchEvent(event)
        when (event.actionMasked) {
            MotionEvent.ACTION_MOVE -> if (line.room > 0) onShare(line.path, ((if (line.beside) event.x else event.y) - grip - line.from) / line.room)
            MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> { held = null; invalidate() }
        }
        return true
    }

    // --- Dragging a screen to its place ------------------------------------------------------------------

    private var aim: Pair<Int?, Side?>? = null

    /** Where it would go: the edge of everything, the nearest side of a pane, or its middle. */
    private fun aimAt(x: Float, y: Float, what: Any): Pair<Int?, Side?>? {
        val (pane, box) = places().panes.entries.firstOrNull { (_, box) -> x.toInt() in box.left - gap..box.right && y.toInt() in box.top - gap..box.bottom } ?: return null
        if (!mayAdd(what)) return pane to null
        fun nearest(left: Float, top: Float, width: Int, height: Int) =
            listOf(Side.LEFT to (x - left) / width, Side.TOP to (y - top) / height, Side.RIGHT to 1 - (x - left) / width, Side.BOTTOM to 1 - (y - top) / height).minBy { it.second }
        if (panes.size > 1) nearest(0f, 0f, width, height).let { (side, near) ->
            val long = if (side == Side.LEFT || side == Side.RIGHT) width else height
            if (near * long < dp(20)) return null to side
        }
        val (side, near) = nearest(box.left.toFloat(), box.top.toFloat(), box.width, box.height)
        return pane to side.takeIf { near < .28f }
    }

    private fun areaOf(pane: Int?, side: Side?): Arrangement.Box? {
        val box = if (pane == null) Arrangement.Box(0, 0, width, height) else places().panes[pane] ?: return null
        return when (side) {
            null -> box
            Side.LEFT -> box.copy(width = box.width / 2)
            Side.TOP -> box.copy(height = box.height / 2)
            Side.RIGHT -> box.copy(left = box.left + box.width / 2, width = box.width / 2)
            Side.BOTTOM -> box.copy(top = box.top + box.height / 2, height = box.height / 2)
        }
    }

    /** Ours alone: a page would take a drag for something dropped into it. */
    override fun dispatchDragEvent(event: DragEvent): Boolean {
        val what = (event.localState as? Dragged)?.what ?: return super.dispatchDragEvent(event)
        val before = aim
        when (event.action) {
            DragEvent.ACTION_DRAG_LOCATION -> aim = aimAt(event.x, event.y, what)
            DragEvent.ACTION_DRAG_EXITED, DragEvent.ACTION_DRAG_ENDED -> aim = null
            DragEvent.ACTION_DROP -> {
                aim = null
                aimAt(event.x, event.y, what)?.let { (pane, side) -> onDropped(what, pane, side) }
            }
        }
        if (aim != before) invalidate()
        return true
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
