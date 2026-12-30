package com.dawunjung.tailremote.android

import android.view.KeyEvent

/** One key event for `trViewer.nativeKey`. */
data class KeyMessage(
    val code: String, val down: Boolean, val repeat: Boolean = false,
    val shift: Boolean = false, val ctrl: Boolean = false, val alt: Boolean = false, val meta: Boolean = false,
    val capsLock: Boolean = false,
) {
    fun toJson() = """{"type":"${if (down) "keydown" else "keyup"}","code":"$code","repeat":$repeat,""" +
        """"shiftKey":$shift,"ctrlKey":$ctrl,"altKey":$alt,"metaKey":$meta,"capsLock":$capsLock}"""
}

/**
 * Remembers what is held so nothing stays stuck on the computer: a release always names the code that was
 * pressed, a modifier the system swallowed is added or dropped to match the event's own modifier state,
 * and [releaseAll] lets go of ordinary keys before modifiers. Idea from TailDesk Mobile's HardwareKeyboard.
 */
class HeldKeys(private val send: (KeyMessage) -> Unit) {
    private data class Physical(val device: Int, val key: Int)
    private class Held(val code: String, val madeUp: Boolean = false)

    private enum class Modifier(val any: Int, val right: Int, val base: String) {
        SHIFT(KeyEvent.META_SHIFT_ON, KeyEvent.META_SHIFT_RIGHT_ON, "Shift"),
        CTRL(KeyEvent.META_CTRL_ON, KeyEvent.META_CTRL_RIGHT_ON, "Control"),
        ALT(KeyEvent.META_ALT_ON, KeyEvent.META_ALT_RIGHT_ON, "Alt"),
        META(KeyEvent.META_META_ON, KeyEvent.META_META_RIGHT_ON, "Meta");

        fun owns(code: String) = code == base + "Left" || code == base + "Right"
    }

    private val held = LinkedHashMap<Physical, Held>()
    private var capsLock = false

    fun down(device: Int, keyCode: Int, scanCode: Int, metaState: Int): Boolean {
        val code = HardwareKeys.codeFor(keyCode, scanCode) ?: return false
        capsLock = metaState and KeyEvent.META_CAPS_LOCK_ON != 0
        val physical = physical(device, keyCode, scanCode)
        held[physical]?.let {
            if (!isModifier(it.code)) emit(it.code, down = true, repeat = true)
            return true
        }
        if (isModifier(code)) dropMadeUp { Modifier.entries.any { m -> m.owns(code) && m.owns(it) } } else align(metaState)
        held[physical] = Held(code)
        emit(code, down = true)
        return true
    }

    fun up(device: Int, keyCode: Int, scanCode: Int, metaState: Int): Boolean {
        if (HardwareKeys.codeFor(keyCode, scanCode) == null) return false
        capsLock = metaState and KeyEvent.META_CAPS_LOCK_ON != 0
        val key = held.remove(physical(device, keyCode, scanCode)) ?: return true
        release(key)
        if (held.values.none { !isModifier(it.code) }) dropMadeUp { true }
        return true
    }

    /** [codes] go down in order and up in reverse. */
    fun press(codes: List<String>) {
        codes.forEachIndexed { index, code ->
            held[Physical(MADE_UP, index)] = Held(code)
            emit(code, down = true)
        }
        for (index in codes.indices.reversed()) held.remove(Physical(MADE_UP, index))?.let(::release)
    }

    fun releaseAll() {
        for ((physical, key) in held.entries.map { it.toPair() }.sortedBy { isModifier(it.second.code) }) {
            held.remove(physical)
            release(key)
        }
    }

    private fun align(metaState: Int) {
        for (modifier in Modifier.entries) {
            val mine = held.filterValues { modifier.owns(it.code) }
            if (metaState and modifier.any == 0) {
                held.keys.removeAll(mine.keys)
                mine.values.forEach(::release)
            } else if (mine.isEmpty()) {
                val code = modifier.base + if (metaState and modifier.right != 0) "Right" else "Left"
                held[Physical(MADE_UP, modifier.ordinal)] = Held(code, madeUp = true)
                emit(code, down = true)
            }
        }
    }

    private fun dropMadeUp(which: (String) -> Boolean) {
        val gone = held.filterValues { it.madeUp && which(it.code) }
        held.keys.removeAll(gone.keys)
        gone.values.forEach(::release)
    }

    /** Two keyboards may hold the same key; the last one to let go counts. */
    private fun release(key: Held) {
        if (held.values.none { it.code == key.code }) emit(key.code, down = false)
    }

    private fun emit(code: String, down: Boolean, repeat: Boolean = false) {
        fun on(modifier: Modifier) = held.values.any { modifier.owns(it.code) }
        send(KeyMessage(code, down, repeat, on(Modifier.SHIFT), on(Modifier.CTRL), on(Modifier.ALT), on(Modifier.META), capsLock))
    }

    private fun isModifier(code: String) = Modifier.entries.any { it.owns(code) }

    /** A layout switch can change the key code between press and release; the scan code cannot change. */
    private fun physical(device: Int, keyCode: Int, scanCode: Int) =
        Physical(device, if (scanCode != 0) scanCode else keyCode or 0x40000000)

    private companion object {
        const val MADE_UP = Int.MIN_VALUE
    }
}
