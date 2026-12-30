package com.dawunjung.tailremote.android

import android.content.Context
import android.util.AttributeSet
import android.view.Gravity
import android.view.HapticFeedbackConstants
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat

/**
 * Keys a phone keyboard lacks. Ctrl, Alt, Shift and Win stay on for the next key, so a shortcut is two taps.
 */
class KeyRow(context: Context, attrs: AttributeSet?) : LinearLayout(context, attrs) {
    /** Codes in the order they go down; they come up in reverse. */
    var onKeys: (List<String>) -> Unit = {}
    private val sticky = LinkedHashSet<String>()
    private val modifiers = LinkedHashMap<String, TextView>()

    /** Names the modifiers the way the computer's own keyboard does. */
    var platform: String? = null
        set(value) {
            if (field == value) return
            field = value
            label()
        }

    private fun label() {
        val labels = when (platform) {
            "macos" -> listOf("⌃", "⌥", "⇧", "⌘")
            "linux" -> listOf("Ctrl", "Alt", "Shift", "Super")
            else -> listOf("Ctrl", "Alt", "Shift", "Win")
        }
        modifiers.values.zip(labels) { view, label -> view.text = label }
    }

    init {
        gravity = Gravity.CENTER_VERTICAL
        setPadding(dp(4), 0, dp(4), 0)
        key("Esc", "Escape")
        key("Tab", "Tab")
        for (code in listOf("ControlLeft", "AltLeft", "ShiftLeft", "MetaLeft")) modifiers[code] = button("") { toggle(code) }
        key(context.getString(R.string.key_hangul), "Lang1")
        key(context.getString(R.string.key_hanja), "Lang2")
        for ((label, code) in listOf("←" to "ArrowLeft", "↓" to "ArrowDown", "↑" to "ArrowUp", "→" to "ArrowRight",
            "Enter" to "Enter", "Del" to "Delete", "Home" to "Home", "End" to "End", "PgUp" to "PageUp", "PgDn" to "PageDown")) key(label, code)
        for (n in 1..12) key("F$n", "F$n")
        key("PrtSc", "PrintScreen")
        label()
    }

    fun clear() {
        sticky.clear()
        modifiers.values.forEach { it.isSelected = false }
    }

    private fun toggle(code: String) {
        if (!sticky.add(code)) sticky.remove(code)
        modifiers[code]?.isSelected = code in sticky
    }

    private fun key(label: String, code: String) = button(label) {
        onKeys(sticky.toList() + code)
        clear()
    }

    private fun button(label: String, action: () -> Unit): TextView = TextView(context).apply {
        text = label
        gravity = Gravity.CENTER
        textSize = 15f
        minWidth = dp(48)
        setPadding(dp(12), 0, dp(12), 0)
        setTextColor(ContextCompat.getColorStateList(context, R.color.key_text))
        setBackgroundResource(R.drawable.key)
        isClickable = true
        setOnClickListener {
            performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP)
            action()
        }
        this@KeyRow.addView(this, LayoutParams(LayoutParams.WRAP_CONTENT, dp(44)).apply { setMargins(dp(2), 0, dp(2), 0) })
    }
}
