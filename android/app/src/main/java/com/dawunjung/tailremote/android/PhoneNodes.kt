package com.dawunjung.tailremote.android

/** What the searches below need of an accessibility node, so that they can be checked on trees of other makers' phones. */
interface PhoneNode {
    val packageName: String
    val id: String
    val text: String
    val description: String
    val isPassword: Boolean
    val isEditable: Boolean
    val isClickable: Boolean
    val children: Sequence<PhoneNode>
    fun click(): Boolean
}

/**
 * The lock screen's own buttons and the system's "share your screen" dialog, found by what they are and never by
 * where they are: every maker places them differently. Nothing here is kept between two calls.
 *
 * Notifications and media players are in the system's windows too, with other apps' buttons: a PIN must never be
 * pressed on those, nor may they agree to anything.
 */
object PhoneNodes {
    enum class Lock { SWIPE, PIN, PASSWORD, PATTERN, SIM }

    /** The system's own words for the keys without a digit, in the phone's language. */
    class Words(val enter: String = "", val delete: String = "")

    private val ENTER = Regex("""(?i).*(key_enter|key_ok|btn_ok|ok_button|enter_button|keypad_ok|btn_letter_ok)""")
    private val DELETE = Regex("""(?i).*(delete_button|key_delete|key_backspace|backspace|btn_delete|keypad_delete)""")
    private val PATTERN = Regex("""(?i).*(lock_?pattern_?(view)?|pattern_(lock|view))""")
    private val SIM = Regex("""(?i).*(sim_?(pin|puk)|(pin|puk)_?sim).*""")
    private val MESSAGE = Regex("""(?i).*(keyguard_message_area|bouncer_message_view|bouncer_(primary|secondary)_message_view|keyguard_bouncer_message|keyguard_hint_text|keyguard_sub_message)""")

    // Not by the package alone: a notification may be built from the system's own layouts.
    private val FOREIGN = Regex("""(?i)expandableNotificationRow|notification_stack_scroller|(.*_)?media_(carousel|host|player|control)s?(_.*)?""")

    private fun all(roots: List<PhoneNode>): Sequence<PhoneNode> = roots.asSequence().flatMap { below(it, it.packageName) }.take(3000)

    private fun below(node: PhoneNode, owner: String): Sequence<PhoneNode> =
        if (node.packageName != owner || FOREIGN.matches(name(node))) emptySequence() else sequenceOf(node) + node.children.flatMap { below(it, owner) }

    private fun name(node: PhoneNode) = node.id.substringAfter(":id/", node.id)

    fun lock(roots: List<PhoneNode>): Lock {
        val nodes = all(roots).toList()
        return when {
            nodes.any { SIM.matches(name(it)) } -> Lock.SIM
            (0..9).all { digit(nodes, it) != null } -> Lock.PIN
            nodes.any { PATTERN.matches(name(it)) } -> Lock.PATTERN
            nodes.any { it.isEditable && it.isPassword } -> Lock.PASSWORD
            else -> Lock.SWIPE
        }
    }

    /** [key] is a digit, `enter` or `delete`. */
    fun key(roots: List<PhoneNode>, key: String, words: Words): PhoneNode? {
        val nodes = all(roots).toList()
        // Without the whole pad a lone "1" is something else: a date, a count of messages.
        if ((0..9).any { digit(nodes, it) == null }) return null
        return when (key) {
            "enter" -> nodes.firstOrNull { ENTER.matches(name(it)) } ?: named(nodes, words.enter, "OK")
            "delete" -> nodes.firstOrNull { DELETE.matches(name(it)) } ?: named(nodes, words.delete)
            else -> key.singleOrNull()?.digitToIntOrNull()?.let { digit(nodes, it) }
        }
    }

    private fun digit(nodes: List<PhoneNode>, digit: Int): PhoneNode? =
        nodes.firstOrNull { name(it) == "key$digit" || name(it) == "key_$digit" }
            // "2", "2 ABC", "2, ABC", but not "20" or "2:15".
            ?: nodes.firstOrNull { node -> node.isClickable && sequenceOf(node.description, node.text).any { it.matches(Regex("""\s*$digit([\s,]+\D*)?""")) } }
            ?: nodes.firstOrNull { node -> node.isClickable && node.children.any { it.text.trim() == "$digit" } }

    private fun named(nodes: List<PhoneNode>, vararg words: String) =
        nodes.firstOrNull { node -> node.isClickable && words.any { it.isNotEmpty() && (node.description.equals(it, true) || node.text.equals(it, true)) } }

    fun passwordField(roots: List<PhoneNode>): PhoneNode? = all(roots).firstOrNull { it.isEditable && it.isPassword }

    /** What the lock screen says, such as "Wrong PIN": the picture of it is black. */
    fun message(roots: List<PhoneNode>): String = all(roots).filter { MESSAGE.matches(name(it)) }
        .flatMap { below(it, it.packageName) }.map { it.text.ifEmpty { it.description }.trim() }.filter { it.isNotEmpty() }.distinct().take(3).joinToString(" ").take(200)

    /** The button that agrees to share the screen, only in a dialog that names this app. */
    fun consent(roots: List<PhoneNode>, app: String): PhoneNode? = roots.firstNotNullOfOrNull { root ->
        val nodes = all(listOf(root)).toList()
        if (nodes.none { app in it.text || app in it.description }) return@firstNotNullOfOrNull null
        nodes.firstOrNull { it.id == "android:id/button1" && it.isClickable }
    }
}
