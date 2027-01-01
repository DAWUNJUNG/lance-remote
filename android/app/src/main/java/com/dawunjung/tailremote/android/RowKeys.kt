package com.dawunjung.tailremote.android

/**
 * What the key row can hold. A key is written as its codes joined by '+', modifiers first
 * ("ControlLeft+KeyC"), so the row is a list of strings that is easy to save and reorder.
 * Labels name keys the way the computer's own keyboard does.
 */
object RowKeys {
    /** The computer's own shortcut key: ⌘ on a Mac, Ctrl elsewhere. */
    const val PRIMARY = "Primary"
    const val ARROWS = "Arrows"
    val ARROW_KEYS = listOf("ArrowUp" to "↑", "ArrowDown" to "↓", "ArrowLeft" to "←", "ArrowRight" to "→")
    val MODIFIERS = listOf("ControlLeft", "AltLeft", "ShiftLeft", "MetaLeft")

    /** These repeat while held; the others offer themselves with each modifier. */
    private val REPEATING = ARROW_KEYS.map { it.first }.toSet() + setOf("Backspace", "Delete", "PageUp", "PageDown")

    val DEFAULT = listOf("Escape", "Tab", ARROWS) + MODIFIERS +
        listOf("Lang1", "$PRIMARY+KeyC", "$PRIMARY+KeyV", "Backspace", "Enter", "Delete")
    val BUILT_IN = DEFAULT + listOf("Lang2", "Home", "End", "PageUp", "PageDown", "Insert", "PrintScreen", "Space") + (1..12).map { "F$it" }

    fun repeats(key: String) = key in REPEATING

    fun codes(key: String, platform: String?) = key.split('+').map { if (it != PRIMARY) it else if (platform == "macos") "MetaLeft" else "ControlLeft" }

    /** The order in which this computer's people know them. */
    fun modifiers(platform: String?) =
        if (platform == "macos") listOf("MetaLeft", "AltLeft", "ControlLeft", "ShiftLeft") else MODIFIERS - if (platform == "android") setOf("MetaLeft") else emptySet()

    /** Null: the name is a word that needs translating (한/영, Space); the caller has it. */
    fun label(key: String, platform: String?, word: (String) -> String?): String {
        val mac = platform == "macos"
        val codes = codes(key, platform)
        // The signs are small and not everyone knows them; alone on a key there is room for the word.
        if (mac) MAC_WORDS[codes.singleOrNull()]?.let { return it }
        return codes.joinToString(if (mac) "" else "+") { code ->
            word(code) ?: when (code) {
                "ControlLeft" -> if (mac) "⌃" else "Ctrl"
                "AltLeft" -> if (mac) "⌥" else "Alt"
                "ShiftLeft" -> if (mac) "⇧" else "Shift"
                "MetaLeft" -> if (mac) "⌘" else if (platform == "linux") "Super" else "Win"
                ARROWS -> "↑↓←→"
                "Escape" -> "Esc"
                "Backspace" -> "⌫"
                "Delete" -> "Del"
                "PageUp" -> "PgUp"
                "PageDown" -> "PgDn"
                "Insert" -> "Ins"
                "PrintScreen" -> "PrtSc"
                else -> ARROW_KEYS.firstOrNull { it.first == code }?.second ?: PUNCTUATION[code] ?: code.removePrefix("Key").removePrefix("Digit")
            }
        }
    }

    private val MAC_WORDS = mapOf("ControlLeft" to "Ctrl", "AltLeft" to "Option", "ShiftLeft" to "Shift")
    private val PUNCTUATION = mapOf("Minus" to "-", "Equal" to "=", "BracketLeft" to "[", "BracketRight" to "]", "Backslash" to "\\",
        "Semicolon" to ";", "Quote" to "'", "Comma" to ",", "Period" to ".", "Slash" to "/", "Backquote" to "`")

    /** The key that types [character] on a US keyboard, or on the Korean one printed on the same keys. */
    fun codeOf(character: Char): String? = when (val key = JAMO.indexOf(character).takeIf { it >= 0 }?.let { "qwertyuiopasdfghjklzxcvbnm"[it] } ?: character.lowercaseChar()) {
        in 'a'..'z' -> "Key${key.uppercaseChar()}"
        in '0'..'9' -> "Digit$key"
        ' ' -> "Space"
        else -> PUNCTUATION.entries.firstOrNull { it.value == key.toString() }?.key
    }

    private const val JAMO = "ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ"

    /** A shortcut the person put together. Made with the computer's own shortcut key, it follows to every computer. */
    fun shortcut(modifiers: Set<String>, code: String, platform: String?): String {
        val own = codes(PRIMARY, platform).single()
        return (MODIFIERS.filter { it in modifiers }.sortedBy { it != own }.map { if (it == own) PRIMARY else it } + code).joinToString("+")
    }

    /** The page's answer, checked like all it says. The first four are on the row already. */
    fun combos(answer: String?): List<Pair<String, String>> = runCatching {
        val list = org.json.JSONArray(answer)
        (0 until minOf(list.length(), 40)).mapNotNull { index ->
            val entry = list.getJSONArray(index)
            val name = HostInfo.cleanName(entry.opt(1)) ?: return@mapNotNull null
            entry.getString(0).takeIf { COMBO.matches(it) && it !in listOf("hangul", "hanja", "esc", "win") }?.let { it to name }
        }
    }.getOrDefault(emptyList())

    private val COMBO = Regex("[a-z-]{2,30}")
    private val CODE = Regex("[A-Za-z0-9]{2,20}")

    /** A saved row, without anything this version does not know how to press. */
    fun clean(row: List<String>) = row.distinct().filter { key ->
        key in BUILT_IN || key.split('+').let { it.size > 1 && it.dropLast(1).all { code -> code == PRIMARY || code in MODIFIERS } && CODE.matches(it.last()) }
    }
}

/** Ctrl, Alt, Shift and the like: one tap for the next key, a quick second tap to stay on, another to let go. */
class Latches {
    enum class State { ONCE, LOCKED }

    private val states = LinkedHashMap<String, State>()
    private var tapped: Pair<String, Long>? = null
    val on: List<String> get() = states.keys.toList()

    operator fun get(code: String) = states[code]

    fun tap(code: String, now: Long) {
        val again = tapped?.let { it.first == code && now - it.second < DOUBLE_TAP } == true
        tapped = code to now
        when {
            states[code] == null -> states[code] = State.ONCE
            again && states[code] == State.ONCE -> states[code] = State.LOCKED
            else -> states.remove(code)
        }
    }

    /** A key was sent, or the row goes away. Returns what is off now. */
    fun used() = states.filterValues { it == State.ONCE }.keys.toList().onEach(states::remove)

    fun drop(code: String) {
        states.remove(code)
    }

    fun clear() = states.clear()

    private companion object {
        const val DOUBLE_TAP = 350L
    }
}
