package com.dawunjung.tailremote.android

import org.json.JSONObject

enum class Phase { CONNECTING, CONNECTED, AUTH, LOCKED, FAILED }

/** [place] on the computer's desktop; null from hosts before 2.5.105. */
data class DisplayInfo(val id: String, val name: String, val primary: Boolean, val virtual: Boolean = false, val place: Arrangement.Box? = null)

data class ViewerState(
    val phase: Phase, val hostName: String?, val hostPlatform: String?, val displayId: String?, val displays: List<DisplayInfo>,
    /** A short drop is being repaired behind the last picture. */
    val healing: Boolean = false,
    /** View only: nothing that is pressed reaches the computer. */
    val watching: Boolean = false,
) {
    /** Nothing to tell the person: it works, or will again in a moment. */
    val calm: Boolean get() = phase == Phase.CONNECTED || healing
}

/** What a page may ask the app. The page runs on the computer's origin, so nothing in it is trusted. */
sealed interface BridgeMessage {
    data class ClipboardRead(val id: Int) : BridgeMessage
    data class ClipboardWrite(val id: Int, val text: String) : BridgeMessage
    data class State(val state: ViewerState) : BridgeMessage

    /** A text field of the viewer itself (a passcode, say) has the focus, so keys stay in the page. */
    data class Editing(val active: Boolean) : BridgeMessage

    /** The person chose this in the viewer's own menu. */
    data class KeySettings(val keymap: String, val capsHangul: Boolean, val typedText: Boolean = true) : BridgeMessage

    /** What the page still holds of the modifiers the key row switched on. */
    data class Modifiers(val codes: List<String>) : BridgeMessage

    /** Something was picked up under the finger. */
    data object LongPress : BridgeMessage

    /** The page loaded again while the person was typing. Only the app can open the keyboard without a tap. */
    data object ShowKeyboard : BridgeMessage

    /** The special keys button of the page; the app has the row. */
    data object ToggleKeys : BridgeMessage

    companion object {
        val KEYMAPS = setOf("smart", "swap", "raw")
        const val MAX_CLIPBOARD = 1_000_000
        private const val MAX_MESSAGE = MAX_CLIPBOARD * 6 + 1_000

        fun parse(raw: String?): BridgeMessage? {
            if (raw == null || raw.length > MAX_MESSAGE) return null
            return runCatching {
                val json = JSONObject(raw)
                when (json.getString("op")) {
                    "clipboardRead" -> ClipboardRead(json.getInt("id"))
                    "clipboardWrite" -> ClipboardWrite(json.getInt("id"), json.getString("text"))
                        .takeIf { it.text.length <= MAX_CLIPBOARD }
                    "state" -> parseState(json.getJSONObject("state"))?.let(::State)
                    "settings" -> KeySettings(json.getString("keymap"), json.getBoolean("capsHangul"), json.optBoolean("typedText", true)).takeIf { it.keymap in KEYMAPS }
                    "modifiers" -> json.getJSONArray("codes").let { codes -> Modifiers(RowKeys.MODIFIERS.filter { code -> (0 until codes.length()).any { codes.opt(it) == code } }) }
                    "longPress" -> LongPress
                    "showKeyboard" -> ShowKeyboard
                    "toggleKeys" -> ToggleKeys
                    "editing" -> Editing(json.getBoolean("active"))
                    else -> null
                }
            }.getOrNull()
        }

        private fun parseState(json: JSONObject): ViewerState? {
            val phase = Phase.entries.firstOrNull { it.name.equals(json.optString("phase"), ignoreCase = true) } ?: return null
            return ViewerState(
                phase, HostInfo.cleanName(json.opt("hostName")), HostInfo.cleanPlatform(json.opt("hostPlatform")),
                HostInfo.cleanId(json.opt("displayId")), HostInfo.parseDisplays(json.optJSONArray("displays")),
                healing = json.optBoolean("healing"), watching = json.optBoolean("watching"),
            )
        }
    }
}
