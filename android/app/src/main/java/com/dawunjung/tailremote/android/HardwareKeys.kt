package com.dawunjung.tailremote.android

import android.view.KeyEvent

/**
 * A physical key as a W3C `KeyboardEvent.code`. Tables adapted from TailDesk Mobile
 * (AGPL-3.0, github.com/akari-sora/taildesk-mobile).
 *
 * The scan code (Linux evdev) names a position, which is what `code` means, so it decides for the keys a
 * layout can relabel. For the rest the Android key code decides, so remaps made in system settings hold,
 * and the scan code covers keys Android has no name for.
 */
object HardwareKeys {
    /** Null: not a key for the computer (Back, volume, media, gamepads); Android handles it. */
    fun codeFor(keyCode: Int, scanCode: Int): String? {
        if (keyCode in LEFT_TO_PHONE) return null
        val byName = BY_KEY_CODE[keyCode]
        val byPosition = PRINTING_BY_SCAN[scanCode]
        if (byPosition != null) return if (byName == null || byName in PRINTING_CODES) byPosition else byName
        return byName ?: OTHER_BY_SCAN[scanCode]
    }

    /** For the on-screen key row when the viewer cannot take keys itself. */
    fun keyCodeFor(code: String): Int? = KEY_CODE_BY_CODE[code]

    private val LEFT_TO_PHONE = setOf(
        KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_HOME, KeyEvent.KEYCODE_APP_SWITCH, KeyEvent.KEYCODE_POWER,
        KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_VOLUME_DOWN, KeyEvent.KEYCODE_VOLUME_MUTE,
    )

    private fun MutableMap<Int, String>.row(first: Int, letters: String) =
        letters.forEachIndexed { index, letter -> put(first + index, "Key$letter") }

    private val PRINTING_BY_SCAN: Map<Int, String> = buildMap {
        for (n in 1..9) put(n + 1, "Digit$n")
        put(11, "Digit0")
        put(12, "Minus")
        put(13, "Equal")
        row(16, "QWERTYUIOP")
        put(26, "BracketLeft")
        put(27, "BracketRight")
        row(30, "ASDFGHJKL")
        put(39, "Semicolon")
        put(40, "Quote")
        put(41, "Backquote")
        put(43, "Backslash")
        row(44, "ZXCVBNM")
        put(51, "Comma")
        put(52, "Period")
        put(53, "Slash")
        put(86, "IntlBackslash")
        put(89, "IntlRo")
        put(124, "IntlYen")
    }
    private val PRINTING_CODES = PRINTING_BY_SCAN.values.toSet()

    private val OTHER_BY_SCAN: Map<Int, String> = buildMap {
        put(1, "Escape"); put(14, "Backspace"); put(15, "Tab"); put(28, "Enter"); put(57, "Space")
        put(29, "ControlLeft"); put(97, "ControlRight")
        put(42, "ShiftLeft"); put(54, "ShiftRight")
        put(56, "AltLeft"); put(100, "AltRight")
        put(125, "MetaLeft"); put(126, "MetaRight"); put(127, "ContextMenu")
        put(58, "CapsLock"); put(69, "NumLock"); put(70, "ScrollLock")
        for (n in 1..10) put(58 + n, "F$n")
        put(87, "F11"); put(88, "F12")
        for (n in 13..24) put(170 + n, "F$n")
        put(55, "NumpadMultiply"); put(96, "NumpadEnter"); put(98, "NumpadDivide")
        put(99, "PrintScreen"); put(119, "Pause")
        put(102, "Home"); put(103, "ArrowUp"); put(104, "PageUp"); put(105, "ArrowLeft"); put(106, "ArrowRight")
        put(107, "End"); put(108, "ArrowDown"); put(109, "PageDown"); put(110, "Insert"); put(111, "Delete")
        put(92, "Convert"); put(93, "KanaMode"); put(94, "NonConvert")
        // KEY_HANGEUL and KEY_HANJA: 한/영 and 한자 on Korean keyboards.
        put(122, "Lang1"); put(123, "Lang2")
    }

    // Named in newer SDKs than minSdk; the numbers are stable.
    private const val KEYCODE_SCREENSHOT = 318
    private const val KEYCODE_F13 = 326

    private val BY_KEY_CODE: Map<Int, String> = buildMap {
        for (n in 0..25) put(KeyEvent.KEYCODE_A + n, "Key" + ('A' + n))
        for (n in 0..9) put(KeyEvent.KEYCODE_0 + n, "Digit$n")
        for (n in 0..11) put(KeyEvent.KEYCODE_F1 + n, "F${n + 1}")
        for (n in 0..11) put(KEYCODE_F13 + n, "F${n + 13}")
        for (n in 0..9) put(KeyEvent.KEYCODE_NUMPAD_0 + n, "Numpad$n")
        put(KeyEvent.KEYCODE_MINUS, "Minus")
        put(KeyEvent.KEYCODE_EQUALS, "Equal")
        put(KeyEvent.KEYCODE_LEFT_BRACKET, "BracketLeft")
        put(KeyEvent.KEYCODE_RIGHT_BRACKET, "BracketRight")
        put(KeyEvent.KEYCODE_SEMICOLON, "Semicolon")
        put(KeyEvent.KEYCODE_APOSTROPHE, "Quote")
        put(KeyEvent.KEYCODE_GRAVE, "Backquote")
        put(KeyEvent.KEYCODE_BACKSLASH, "Backslash")
        put(KeyEvent.KEYCODE_COMMA, "Comma")
        put(KeyEvent.KEYCODE_PERIOD, "Period")
        put(KeyEvent.KEYCODE_SLASH, "Slash")
        put(KeyEvent.KEYCODE_YEN, "IntlYen")
        put(KeyEvent.KEYCODE_RO, "IntlRo")
        put(KeyEvent.KEYCODE_ESCAPE, "Escape")
        put(KeyEvent.KEYCODE_TAB, "Tab")
        put(KeyEvent.KEYCODE_SPACE, "Space")
        put(KeyEvent.KEYCODE_ENTER, "Enter")
        put(KeyEvent.KEYCODE_DEL, "Backspace")
        put(KeyEvent.KEYCODE_FORWARD_DEL, "Delete")
        put(KeyEvent.KEYCODE_INSERT, "Insert")
        put(KeyEvent.KEYCODE_MOVE_HOME, "Home")
        put(KeyEvent.KEYCODE_MOVE_END, "End")
        put(KeyEvent.KEYCODE_PAGE_UP, "PageUp")
        put(KeyEvent.KEYCODE_PAGE_DOWN, "PageDown")
        put(KeyEvent.KEYCODE_DPAD_UP, "ArrowUp")
        put(KeyEvent.KEYCODE_DPAD_DOWN, "ArrowDown")
        put(KeyEvent.KEYCODE_DPAD_LEFT, "ArrowLeft")
        put(KeyEvent.KEYCODE_DPAD_RIGHT, "ArrowRight")
        put(KeyEvent.KEYCODE_MENU, "ContextMenu")
        put(KeyEvent.KEYCODE_SYSRQ, "PrintScreen")
        put(KEYCODE_SCREENSHOT, "PrintScreen")
        put(KeyEvent.KEYCODE_BREAK, "Pause")
        put(KeyEvent.KEYCODE_CTRL_LEFT, "ControlLeft")
        put(KeyEvent.KEYCODE_CTRL_RIGHT, "ControlRight")
        put(KeyEvent.KEYCODE_SHIFT_LEFT, "ShiftLeft")
        put(KeyEvent.KEYCODE_SHIFT_RIGHT, "ShiftRight")
        put(KeyEvent.KEYCODE_ALT_LEFT, "AltLeft")
        put(KeyEvent.KEYCODE_ALT_RIGHT, "AltRight")
        put(KeyEvent.KEYCODE_META_LEFT, "MetaLeft")
        put(KeyEvent.KEYCODE_META_RIGHT, "MetaRight")
        put(KeyEvent.KEYCODE_CAPS_LOCK, "CapsLock")
        put(KeyEvent.KEYCODE_NUM_LOCK, "NumLock")
        put(KeyEvent.KEYCODE_SCROLL_LOCK, "ScrollLock")
        put(KeyEvent.KEYCODE_NUMPAD_ADD, "NumpadAdd")
        put(KeyEvent.KEYCODE_NUMPAD_SUBTRACT, "NumpadSubtract")
        put(KeyEvent.KEYCODE_NUMPAD_MULTIPLY, "NumpadMultiply")
        put(KeyEvent.KEYCODE_NUMPAD_DIVIDE, "NumpadDivide")
        put(KeyEvent.KEYCODE_NUMPAD_DOT, "NumpadDecimal")
        put(KeyEvent.KEYCODE_NUMPAD_COMMA, "NumpadComma")
        put(KeyEvent.KEYCODE_NUMPAD_ENTER, "NumpadEnter")
        put(KeyEvent.KEYCODE_NUMPAD_EQUALS, "NumpadEqual")
        put(KeyEvent.KEYCODE_HENKAN, "Convert")
        put(KeyEvent.KEYCODE_MUHENKAN, "NonConvert")
        put(KeyEvent.KEYCODE_KATAKANA_HIRAGANA, "KanaMode")
        // Android's generic layout names scan codes 122 and 123 after the Japanese keys on the same usages.
        put(KeyEvent.KEYCODE_KANA, "Lang1")
        put(KeyEvent.KEYCODE_EISU, "Lang2")
    }
    private val KEY_CODE_BY_CODE = BY_KEY_CODE.entries.associate { it.value to it.key }
}
