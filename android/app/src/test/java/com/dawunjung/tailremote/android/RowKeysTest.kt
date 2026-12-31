package com.dawunjung.tailremote.android

import android.net.NetworkCapabilities
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class RowKeysTest {
    private fun label(key: String, platform: String?) = RowKeys.label(key, platform) { if (it == "Lang1") "한/영" else null }

    @Test fun namesKeysLikeTheComputersOwnKeyboard() {
        assertEquals("⌘C", label("Primary+KeyC", "macos"))
        assertEquals("Ctrl+C", label("Primary+KeyC", "windows"))
        assertEquals("Option", label("AltLeft", "macos"))
        assertEquals("⌥Tab", label("AltLeft+Tab", "macos"))
        assertEquals("Win", label("MetaLeft", "windows"))
        assertEquals("Super", label("MetaLeft", "linux"))
        assertEquals("한/영", label("Lang1", "windows"))
        assertEquals("Ctrl+1", label("ControlLeft+Digit1", null))
        for (key in RowKeys.BUILT_IN) assertFalse(key, "⌘" in label(key, "windows"))
        assertEquals(listOf("MetaLeft", "KeyV"), RowKeys.codes("Primary+KeyV", "macos"))
    }

    @Test fun makesShortcutsFromEnglishOrKoreanLetters() {
        assertEquals("KeyS", RowKeys.codeOf('s'))
        assertEquals("KeyS", RowKeys.codeOf('ㄴ'))
        assertEquals("KeyM", RowKeys.codeOf('ㅡ'))
        assertEquals("Slash", RowKeys.codeOf('/'))
        assertNull(RowKeys.codeOf('한'))
        assertEquals("Primary+ShiftLeft+KeyS", RowKeys.shortcut(setOf("ShiftLeft", "MetaLeft"), "KeyS", "macos"))
        assertEquals("Primary+AltLeft+KeyT", RowKeys.shortcut(setOf("AltLeft", "ControlLeft"), "KeyT", "linux"))
        assertEquals("ControlLeft+KeyA", RowKeys.shortcut(setOf("ControlLeft"), "KeyA", "macos"))
    }

    @Test fun keepsOnlyKeysItCanPress() {
        val saved = listOf("Escape", "Primary+KeyC", "Escape", "", "KeyC+Primary", "x');alert(1)//", "Primary+", "Bogus", "ShiftLeft+F5")
        assertEquals(listOf("Escape", "Primary+KeyC", "ShiftLeft+F5"), RowKeys.clean(saved))
        assertEquals(RowKeys.DEFAULT, RowKeys.clean(RowKeys.DEFAULT))
    }

    @Test fun takesOnlyPlainCombosFromThePage() {
        val answer = """[["esc","Esc"],["lock","화면 잠금"],["x');alert(1)//","나쁨"],["screenshot",7],["task-manager","작업 관리자"]]"""
        assertEquals(listOf("lock" to "화면 잠금", "task-manager" to "작업 관리자"), RowKeys.combos(answer))
        for (nothing in listOf(null, "null", "false", "{}", "[1]")) assertEquals(emptyList<Pair<String, String>>(), RowKeys.combos(nothing))
    }

    @Test fun latchesForOneKeyOrUntilTappedAgain() {
        val keys = Latches()
        keys.tap("ControlLeft", 1000)
        keys.used()
        assertNull(keys["ControlLeft"])
        keys.tap("ControlLeft", 5000)
        keys.tap("ControlLeft", 5300)
        keys.tap("ShiftLeft", 5400)
        keys.used()
        assertEquals(listOf("ControlLeft"), keys.on)
        keys.tap("ControlLeft", 5500)
        assertEquals(emptyList<String>(), keys.on)
        // Two slow taps are on and off.
        keys.tap("AltLeft", 9000)
        keys.tap("AltLeft", 9400)
        assertNull(keys["AltLeft"])
    }

    @Test fun hearsRealNetworkChangesOnly() {
        val filter = ChangeFilter()
        assertFalse("where things stand", filter.changed("wifi a"))
        assertFalse(filter.changed("wifi a"))
        assertTrue(filter.changed("mobile b"))
        assertFalse("gone: nothing to try", filter.changed(""))
        assertTrue("back", filter.changed("mobile b"))
        assertTrue(filter.changed("mobile c"))
    }

    @Test fun mobileBesideWifiIsNoChange() {
        val wifi = Link(listOf(NetworkCapabilities.TRANSPORT_WIFI), true)
        val mobile = Link(listOf(NetworkCapabilities.TRANSPORT_CELLULAR), true)
        val tailscale = Link(listOf(NetworkCapabilities.TRANSPORT_CELLULAR, NetworkCapabilities.TRANSPORT_VPN), true)
        assertEquals(mapOf("w" to wifi, "v" to tailscale), inUse(mapOf("w" to wifi, "m" to mobile, "v" to tailscale)))
        assertEquals("Wi-Fi without internet", setOf("w", "m"), inUse(mapOf("w" to wifi.copy(validated = false), "m" to mobile)).keys)
        assertEquals("out of the house", setOf("m", "v"), inUse(mapOf("m" to mobile, "v" to tailscale)).keys)
    }

    @Test fun logRepeatsNothingAndKnowsAShakyLine() {
        val desk = HostAddress("desk.tail0000.ts.net", 7443)
        val start = 1_000_000L
        val before = ConnectionLog.all().size
        repeat(3) { ConnectionLog.add(R.string.log_no_answer, desk, "SocketTimeoutException", start + it) }
        assertEquals(before + 1, ConnectionLog.all().size)
        ConnectionLog.add(R.string.log_no_answer, desk, "desk.tail0000.ts.net:7443 refused", start + 5)
        assertNull("only the kind of an error", ConnectionLog.all().last().detail)
        for (at in 1..3) { ConnectionLog.add(R.string.log_dropped, desk, now = start + at * 60_000); ConnectionLog.add(R.string.log_connected, desk, now = start + at * 60_000 + 1) }
        assertTrue(ConnectionLog.isUnstable(start + 4 * 60_000))
        assertFalse(ConnectionLog.isUnstable(start + 20 * 60_000))
        repeat(300) { ConnectionLog.add(if (it % 2 == 0) R.string.log_connected else R.string.log_connecting, desk) }
        assertEquals(200, ConnectionLog.all().size)
    }
}
