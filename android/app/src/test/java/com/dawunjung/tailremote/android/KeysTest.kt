package com.dawunjung.tailremote.android

import android.view.KeyEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Test

class KeysTest {
    private val sent = ArrayList<KeyMessage>()
    private val keys = HeldKeys(sent::add)
    private fun log() = sent.map { (if (it.down) "+" else "-") + it.code + (if (it.repeat) "*" else "") }.also { sent.clear() }

    @Test fun mapsPositionsAndNamedKeys() {
        assertEquals("KeyA", HardwareKeys.codeFor(KeyEvent.KEYCODE_A, 30))
        // French layout: the key left of S prints Q, but its position is still KeyA.
        assertEquals("KeyA", HardwareKeys.codeFor(KeyEvent.KEYCODE_Q, 30))
        // Caps Lock remapped to Ctrl in system settings.
        assertEquals("ControlLeft", HardwareKeys.codeFor(KeyEvent.KEYCODE_CTRL_LEFT, 58))
        assertEquals("CapsLock", HardwareKeys.codeFor(KeyEvent.KEYCODE_CAPS_LOCK, 58))
        assertEquals("MetaLeft", HardwareKeys.codeFor(KeyEvent.KEYCODE_META_LEFT, 125))
        assertEquals("AltRight", HardwareKeys.codeFor(KeyEvent.KEYCODE_ALT_RIGHT, 100))
        assertEquals("F13", HardwareKeys.codeFor(KeyEvent.KEYCODE_UNKNOWN, 183))
        assertEquals("NumpadEnter", HardwareKeys.codeFor(KeyEvent.KEYCODE_NUMPAD_ENTER, 96))
        assertEquals("PrintScreen", HardwareKeys.codeFor(KeyEvent.KEYCODE_SYSRQ, 99))
    }

    @Test fun mapsHangulAndHanja() {
        assertEquals("Lang1", HardwareKeys.codeFor(KeyEvent.KEYCODE_KANA, 122))
        assertEquals("Lang2", HardwareKeys.codeFor(KeyEvent.KEYCODE_EISU, 123))
        assertEquals("Lang1", HardwareKeys.codeFor(KeyEvent.KEYCODE_LANGUAGE_SWITCH, 122))
    }

    @Test fun leavesPhoneKeysAlone() {
        for (key in listOf(KeyEvent.KEYCODE_BACK, KeyEvent.KEYCODE_VOLUME_UP, KeyEvent.KEYCODE_HOME)) assertNull(HardwareKeys.codeFor(key, 0))
        assertNull(HardwareKeys.codeFor(KeyEvent.KEYCODE_BUTTON_A, 304))
        assertFalse(keys.down(1, KeyEvent.KEYCODE_BACK, 158, 0))
    }

    @Test fun carriesModifiersLikeABrowser() {
        keys.down(1, KeyEvent.KEYCODE_CTRL_LEFT, 29, KeyEvent.META_CTRL_ON)
        keys.down(1, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        assertEquals("""{"type":"keydown","code":"KeyC","repeat":false,"shiftKey":false,"ctrlKey":true,"altKey":false,"metaKey":false,"capsLock":false}""", sent.last().toJson())
        keys.down(1, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        keys.up(1, KeyEvent.KEYCODE_C, 46, KeyEvent.META_CTRL_ON)
        keys.up(1, KeyEvent.KEYCODE_CTRL_LEFT, 29, 0)
        assertFalse(sent.last().ctrl)
        assertEquals(listOf("+ControlLeft", "+KeyC", "+KeyC*", "-KeyC", "-ControlLeft"), log())
    }

    @Test fun repairsModifiersTheSystemSwallowed() {
        keys.down(1, KeyEvent.KEYCODE_L, 38, KeyEvent.META_META_ON)
        keys.up(1, KeyEvent.KEYCODE_L, 38, KeyEvent.META_META_ON)
        assertEquals(listOf("+MetaLeft", "+KeyL", "-KeyL", "-MetaLeft"), log())
        keys.down(1, KeyEvent.KEYCODE_ALT_LEFT, 56, KeyEvent.META_ALT_ON)
        keys.down(1, KeyEvent.KEYCODE_A, 30, 0)
        assertEquals(listOf("+AltLeft", "-AltLeft", "+KeyA"), log())
    }

    @Test fun releasesWhatWasPressed() {
        keys.down(1, KeyEvent.KEYCODE_SHIFT_LEFT, 42, KeyEvent.META_SHIFT_ON)
        keys.down(1, KeyEvent.KEYCODE_A, 30, KeyEvent.META_SHIFT_ON)
        log()
        keys.releaseAll()
        assertEquals(listOf("-KeyA", "-ShiftLeft"), log())
        keys.up(1, KeyEvent.KEYCODE_A, 30, 0)
        assertEquals(emptyList<String>(), log())
    }
}
