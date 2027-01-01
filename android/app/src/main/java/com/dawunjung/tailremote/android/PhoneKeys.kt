package com.dawunjung.tailremote.android

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.os.SystemClock
import android.view.KeyCharacterMap
import android.view.KeyEvent
import androidx.annotation.RequiresApi

/**
 * A computer's keyboard on the phone. The names are those of KeyboardEvent.code. Android takes keys only for the
 * field that is being typed into, and a handful of its own actions always. Main thread only.
 */
@RequiresApi(Build.VERSION_CODES.TIRAMISU)
class PhoneKeys(private val service: AccessibilityService, private val lock: () -> Unit, private val wake: () -> Unit, private val hangulChanged: (Boolean) -> Unit) {
    private val hangul = Hangul()
    private var korean = false
    private val layout by lazy { KeyCharacterMap.load(KeyCharacterMap.VIRTUAL_KEYBOARD) }

    private var keySent = false

    private fun field() = service.inputMethod?.currentInputConnection

    /**
     * The field to put text into. The app that owns it queues a key once more but takes text at once, so text would
     * overtake an arrow. Once the app has answered a question, the key is in its queue and the text comes after it.
     */
    private fun fieldForText() = field()?.also {
        if (keySent) it.getCursorCapsMode(0)
        keySent = false
    }

    /** The place to type may be another one now. */
    fun settle() = hangul.reset()

    fun text(text: String) {
        settle()
        fieldForText()?.commitText(text, 1, null)
    }

    fun press(code: String, mods: Int) {
        if (code == "Lang1" || code == "HangulMode") {
            settle()
            korean = !korean
            return hangulChanged(korean)
        }
        if (code.startsWith("Shift")) return
        when (code) {
            "Sleep" -> return lock()
            "WakeUp" -> return wake()
        }
        ACTIONS[code]?.let { settle(); service.performGlobalAction(it); return }
        val field = field()
        val key = KEYS[code] ?: return
        if (field == null) {
            AWAY[code]?.let(service::performGlobalAction)
            return
        }
        val shift = mods and SHIFT != 0
        if (mods and (CTRL or ALT or META) == 0) {
            if (korean && code.startsWith("Key")) hangul.type(code[3].lowercaseChar(), shift)?.let { return change(it) }
            if (code == "Backspace") hangul.back()?.let { return change(it) }
            val typed = layout.get(key, if (shift) KeyEvent.META_SHIFT_ON else 0)
            if (typed > 0 && typed != '\n'.code && typed != '\t'.code) return text(typed.toChar().toString())
        }
        settle()
        var meta = if (shift) KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON else 0
        // Command on a Mac is Ctrl here.
        if (mods and (CTRL or META) != 0) meta = meta or KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        if (mods and ALT != 0) meta = meta or KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        val now = SystemClock.uptimeMillis()
        field.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_DOWN, key, 0, meta))
        field.sendKeyEvent(KeyEvent(now, now, KeyEvent.ACTION_UP, key, 0, meta))
        keySent = true
    }

    private fun change(change: Hangul.Change) {
        val field = fieldForText() ?: return
        if (change.replace) field.deleteSurroundingText(1, 0)
        if (change.text.isNotEmpty()) field.commitText(change.text, 1, null)
    }

    private companion object {
        const val SHIFT = 1
        const val CTRL = 2
        const val ALT = 4
        const val META = 8

        val ACTIONS = mapOf(
            "BrowserBack" to AccessibilityService.GLOBAL_ACTION_BACK, "Escape" to AccessibilityService.GLOBAL_ACTION_BACK,
            "BrowserHome" to AccessibilityService.GLOBAL_ACTION_HOME, "AppSwitch" to AccessibilityService.GLOBAL_ACTION_RECENTS,
            "Notifications" to AccessibilityService.GLOBAL_ACTION_NOTIFICATIONS,
        )

        /** Without a field to type into, the keys that move about a screen still do. */
        val AWAY = mapOf(
            "ArrowUp" to AccessibilityService.GLOBAL_ACTION_DPAD_UP, "ArrowDown" to AccessibilityService.GLOBAL_ACTION_DPAD_DOWN,
            "ArrowLeft" to AccessibilityService.GLOBAL_ACTION_DPAD_LEFT, "ArrowRight" to AccessibilityService.GLOBAL_ACTION_DPAD_RIGHT,
            "Enter" to AccessibilityService.GLOBAL_ACTION_DPAD_CENTER, "NumpadEnter" to AccessibilityService.GLOBAL_ACTION_DPAD_CENTER,
        )

        val KEYS = buildMap {
            ('A'..'Z').forEach { put("Key$it", KeyEvent.KEYCODE_A + (it - 'A')) }
            (0..9).forEach { put("Digit$it", KeyEvent.KEYCODE_0 + it); put("Numpad$it", KeyEvent.KEYCODE_0 + it) }
            putAll(mapOf(
                "Minus" to KeyEvent.KEYCODE_MINUS, "Equal" to KeyEvent.KEYCODE_EQUALS, "BracketLeft" to KeyEvent.KEYCODE_LEFT_BRACKET, "BracketRight" to KeyEvent.KEYCODE_RIGHT_BRACKET,
                "Backslash" to KeyEvent.KEYCODE_BACKSLASH, "IntlBackslash" to KeyEvent.KEYCODE_BACKSLASH, "Semicolon" to KeyEvent.KEYCODE_SEMICOLON, "Quote" to KeyEvent.KEYCODE_APOSTROPHE,
                "Backquote" to KeyEvent.KEYCODE_GRAVE, "Comma" to KeyEvent.KEYCODE_COMMA, "Period" to KeyEvent.KEYCODE_PERIOD, "Slash" to KeyEvent.KEYCODE_SLASH, "Space" to KeyEvent.KEYCODE_SPACE,
                "NumpadAdd" to KeyEvent.KEYCODE_NUMPAD_ADD, "NumpadSubtract" to KeyEvent.KEYCODE_NUMPAD_SUBTRACT, "NumpadMultiply" to KeyEvent.KEYCODE_NUMPAD_MULTIPLY,
                "NumpadDivide" to KeyEvent.KEYCODE_NUMPAD_DIVIDE, "NumpadDecimal" to KeyEvent.KEYCODE_PERIOD, "NumpadEnter" to KeyEvent.KEYCODE_ENTER,
                "Enter" to KeyEvent.KEYCODE_ENTER, "Tab" to KeyEvent.KEYCODE_TAB, "Backspace" to KeyEvent.KEYCODE_DEL, "Delete" to KeyEvent.KEYCODE_FORWARD_DEL,
                "Home" to KeyEvent.KEYCODE_MOVE_HOME, "End" to KeyEvent.KEYCODE_MOVE_END, "PageUp" to KeyEvent.KEYCODE_PAGE_UP, "PageDown" to KeyEvent.KEYCODE_PAGE_DOWN,
                "ArrowUp" to KeyEvent.KEYCODE_DPAD_UP, "ArrowDown" to KeyEvent.KEYCODE_DPAD_DOWN, "ArrowLeft" to KeyEvent.KEYCODE_DPAD_LEFT, "ArrowRight" to KeyEvent.KEYCODE_DPAD_RIGHT,
            ))
        }
    }
}
