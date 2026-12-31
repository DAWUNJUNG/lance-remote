package com.dawunjung.tailremote.android

import android.content.Context
import android.os.SystemClock
import android.util.AttributeSet
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.HorizontalScrollView
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible

/** Words a key's name needs; the rest is the same in every language. */
fun Context.keyLabel(key: String, platform: String?) = RowKeys.label(key, platform) {
    when (it) {
        "Lang1" -> getString(R.string.key_hangul)
        "Lang2" -> getString(R.string.key_hanja)
        "Space" -> getString(R.string.key_space)
        else -> null
    }
}

fun Context.keyCap(label: String) = TextView(this).apply {
    text = label
    gravity = Gravity.CENTER
    textSize = 14f
    maxLines = 1
    minWidth = dp(42)
    setPadding(dp(10), 0, dp(10), 0)
    setTextColor(getColorStateList(R.color.key_text))
    setBackgroundResource(R.drawable.key)
    accessibilityDelegate = object : View.AccessibilityDelegate() {
        override fun onInitializeAccessibilityNodeInfo(host: View, info: android.view.accessibility.AccessibilityNodeInfo) {
            super.onInitializeAccessibilityNodeInfo(host, info)
            info.className = android.widget.Button::class.java.name
        }
    }
}

/**
 * The keys a phone keyboard lacks, in one row that sits on top of it and never closes it. Holding a key
 * offers it with each modifier in the same place; arrows and the like repeat instead. Sizes and behaviour
 * from Orca Mobile's MobileBrowserPageKeys.tsx and accessory keys (MIT).
 */
class KeyRow(context: Context, attrs: AttributeSet?) : LinearLayout(context, attrs) {
    /** Codes in the order they go down; they come up in reverse. */
    var onKeys: (codes: List<String>, latched: List<String>) -> Unit = { _, _ -> }

    /** A modifier went on or off or stays on now. The page holds it, for letters and clicks too. */
    var onLatch: (code: String, lock: Boolean) -> Unit = { _, _ -> }
    /** Something was switched on or off. */
    var onMarked: () -> Unit = {}
    var onMore: () -> Unit = {}
    var onHideKeyboard: () -> Unit = {}

    var platform: String? = null
        set(value) {
            if (field == value) return
            field = value
            build()
        }
    var typing = false
        set(value) {
            field = value
            hide.isVisible = value
        }

    private val latches = Latches()
    val locked get() = latches.on.any { latches[it] == Latches.State.LOCKED }
    private val caps = LinkedHashMap<String, TextView>()
    private val keys = LinearLayout(context).apply { gravity = Gravity.CENTER_VERTICAL; setPadding(dp(4), 0, dp(4), 0) }
    private val scroll = HorizontalScrollView(context).apply {
        isHorizontalScrollBarEnabled = false
        isHorizontalFadingEdgeEnabled = true
        setFadingEdgeLength(dp(16))
        addView(keys, LayoutParams(WRAP_CONTENT, LayoutParams.MATCH_PARENT))
    }
    private val hide: View

    init {
        addView(scroll, LayoutParams(0, LayoutParams.MATCH_PARENT, 1f))
        side(R.drawable.ic_more_keys, R.string.more_keys) { onMore() }
        hide = side(R.drawable.ic_hide_keyboard, R.string.hide_keyboard) { onHideKeyboard() }.apply { isVisible = false }
        build()
    }

    /** Shows the saved row again. */
    fun build() {
        keys.removeAllViews()
        caps.clear()
        for (key in Settings.keyRow) when (key) {
            RowKeys.ARROWS -> addArrows()
            in RowKeys.MODIFIERS -> caps[key] = cap(key) { tapModifier(key) }
            else -> cap(key).also { view ->
                if (RowKeys.repeats(key)) view.repeatWhileHeld { press(key) }
                else if ('+' in key) view.setOnClickListener { press(key) }
                else {
                    view.setOnClickListener { press(key) }
                    view.setOnLongClickListener { offer(key); true }
                }
            }
        }
        mark()
    }

    fun press(key: String) {
        val codes = RowKeys.codes(key, platform)
        onKeys(codes, latches.on)
        latches.used()
        mark()
    }

    /** What the page still holds. A key, a letter or a click used up the rest. */
    fun pageHolds(codes: List<String>) {
        (latches.on - codes.toSet()).forEach(latches::drop)
        mark()
    }

    /** The row goes out of sight: what was meant for the next key goes with it. */
    fun dropOnce() {
        val gone = latches.used().ifEmpty { return }
        gone.forEach { onLatch(it, false) }
        mark()
    }

    fun showLocked() = caps.entries.firstOrNull { latches[it.key] == Latches.State.LOCKED }?.value?.let { it.requestRectangleOnScreen(android.graphics.Rect(0, 0, it.width, it.height)) }

    fun clear() {
        latches.clear()
        mark()
    }

    private fun tapModifier(code: String) {
        latches.tap(code, SystemClock.uptimeMillis())
        onLatch(code, latches[code] == Latches.State.LOCKED)
        Buzz.PICK.on(this)
        mark()
    }

    private fun mark() {
        for ((code, view) in caps) {
            val state = latches[code]
            view.isSelected = state != null
            view.isActivated = state == Latches.State.LOCKED
            view.stateDescriptionCompat(when (state) {
                Latches.State.LOCKED -> R.string.key_locked
                Latches.State.ONCE -> R.string.key_on
                null -> R.string.key_off
            })
        }
        onMarked()
    }

    /**
     * The same row offers the held key with each modifier. The finger is still down, but its release belongs
     * to the key it started on, which is gone.
     */
    private fun offer(key: String) {
        keys.removeAllViews()
        for (modifier in RowKeys.modifiers(platform)) cap("$modifier+$key") {
            build()
            press("$modifier+$key")
        }
        keys.addView(context.keyCap("✕").apply {
            slim(6)
            contentDescription = context.getString(R.string.cancel)
            setOnClickListener { build() }
        }, spaced())
        scroll.scrollTo(0, 0)
    }

    private fun cap(key: String, action: (() -> Unit)? = null) = context.keyCap(context.keyLabel(key, platform)).also { view ->
        view.slim(6)
        action?.let { run -> view.setOnClickListener { run() } }
        keys.addView(view, spaced())
    }

    private fun spaced() = LayoutParams(WRAP_CONTENT, dp(48)).apply { setMargins(dp(3), 0, dp(3), 0) }

    /** One key split four ways, so all the arrows fit beside Esc and Tab. */
    private fun addArrows() {
        val group = LinearLayout(context).apply { setBackgroundResource(R.drawable.key); slim(6) }
        for ((code, label) in RowKeys.ARROW_KEYS) group.addView(context.keyCap(label).apply {
            minWidth = 0
            setPadding(0, 0, 0, 0)
            setBackgroundResource(R.drawable.key_part)
            slim(6)
            repeatWhileHeld { press(code) }
        }, LayoutParams(dp(40), dp(48)))
        keys.addView(group, spaced())
    }

    private fun side(icon: Int, name: Int, action: () -> Unit) = ImageButton(context, null, 0, R.style.StageButton).apply {
        setImageResource(icon)
        imageTintList = context.getColorStateList(R.color.on_stage)
        contentDescription = context.getString(name)
        tooltipText = contentDescription
        setOnClickListener { action() }
        this@KeyRow.addView(this, LayoutParams(dp(48), LayoutParams.MATCH_PARENT))
    }
}

private fun View.stateDescriptionCompat(text: Int) = androidx.core.view.ViewCompat.setStateDescription(this, context.getString(text))

/** Arrows under the thumb, over the picture. The bar on top moves it; it stays where it was put. */
class KeyPad(context: Context, attrs: AttributeSet?) : LinearLayout(context, attrs) {
    var onKey: (String) -> Unit = {}

    init {
        orientation = VERTICAL
        setBackgroundResource(R.drawable.pad)
        setPadding(dp(6), 0, dp(6), dp(6))
        addView(View(context).apply {
            setBackgroundResource(R.drawable.pad_handle)
            contentDescription = context.getString(R.string.move_pad)
            drag(this)
        }, LayoutParams(dp(3 * 56), dp(28)))
        for (line in listOf(listOf("Escape", "ArrowUp", "Backspace"), listOf("ArrowLeft", "Enter", "ArrowRight"), listOf("Tab", "ArrowDown", "Delete"))) {
            val row = LinearLayout(context).apply { isBaselineAligned = false }
            for (key in line) row.addView(context.keyCap(context.keyLabel(key, null)).apply {
                setPadding(0, 0, 0, 0)
                textSize = if (key.startsWith("Arrow")) 20f else 13f
                if (RowKeys.repeats(key)) repeatWhileHeld { onKey(key) } else setOnClickListener { onKey(key) }
            }, LayoutParams(dp(52), dp(48)).apply { setMargins(dp(2), dp(2), dp(2), dp(2)) })
            addView(row)
        }
    }

    @android.annotation.SuppressLint("ClickableViewAccessibility") // Moving is a convenience; every key works where it is.
    private fun drag(handle: View) {
        var fromX = 0f
        var fromY = 0f
        handle.setOnTouchListener { _, event ->
            when (event.actionMasked) {
                android.view.MotionEvent.ACTION_DOWN -> { fromX = x - event.rawX; fromY = y - event.rawY }
                android.view.MotionEvent.ACTION_MOVE -> {
                    val area = parent as View
                    Settings.padPlace = Pair((event.rawX + fromX) / (area.width - width).coerceAtLeast(1), (event.rawY + fromY) / (area.height - height).coerceAtLeast(1))
                    place()
                }
            }
            true
        }
    }

    /** Kept as a share of the free room, so it is never off screen after a rotation. */
    fun place() {
        val area = parent as? View ?: return
        val (across, down) = Settings.padPlace
        translationX = (area.width - width).coerceAtLeast(0) * across.coerceIn(0f, 1f)
        translationY = (area.height - height).coerceAtLeast(0) * down.coerceIn(0f, 1f)
    }

    override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
        super.onLayout(changed, l, t, r, b)
        place()
    }
}
