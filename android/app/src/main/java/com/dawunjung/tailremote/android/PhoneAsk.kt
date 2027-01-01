package com.dawunjung.tailremote.android

import java.security.SecureRandom

/**
 * A device of the tailnet without the access code asks to be let in, and the person at the phone says yes or no.
 * One at a time, and only while that device is really waiting. [changed] is called from any thread.
 */
class PhoneAsk(private val now: () -> Long = System::currentTimeMillis, private val changed: () -> Unit) {
    /** [number] is shown on both sides, so that it is clear which device is meant. */
    class Ask(val from: String, val name: String, val number: Int, internal val since: Long) {
        val id = PhoneAccess.newCode()
        internal var seen = since
        internal var allowed = false
    }

    enum class Answer { WAIT, YES, NO }

    private var ask: Ask? = null
    private val refused = HashMap<String, Long>()

    /** What the person still has to answer. */
    val open: Ask? @Synchronized get() = current()?.takeIf { !it.allowed }

    private fun current() = ask?.takeIf { now() - it.since < LONGEST && now() - it.seen < SILENT }

    /**
     * Null while somebody else is waiting, or soon after a no. Asking anew takes the place of the same device's old
     * question but not more time, and waiting to the end without an answer counts as a no: others get their turn.
     */
    fun start(from: String, name: String): Ask? = synchronized(this) {
        refused.values.removeAll { now() - it >= AFTER_NO }
        ask?.takeIf { !it.allowed && now() - it.since >= LONGEST && it.seen - it.since >= LONGEST - SILENT }?.let { refused[it.from] = it.since + LONGEST; ask = null }
        if (from in refused && now() - refused.getValue(from) < AFTER_NO || current()?.from.let { it != null && it != from }) return null
        Ask(from, name, SecureRandom().nextInt(90) + 10, current()?.since ?: now()).also { it.seen = now(); ask = it }
    }.also { changed() }

    fun answer(id: String, yes: Boolean) {
        synchronized(this) {
            val asked = current()?.takeIf { it.id == id && !it.allowed } ?: return
            if (yes) asked.allowed = true else { refused[asked.from] = now(); ask = null }
        }
        changed()
    }

    /** How it stands, for the device that asked. A yes is given out once. */
    @Synchronized fun look(id: String, from: String): Answer {
        val asked = current()?.takeIf { it.id == id && it.from == from } ?: return Answer.NO
        asked.seen = now()
        if (!asked.allowed) return Answer.WAIT
        ask = null
        return Answer.YES
    }

    fun clear() {
        synchronized(this) { ask = null }
        changed()
    }

    companion object {
        const val LONGEST = 120_000L
        const val SILENT = 15_000L
        const val AFTER_NO = 60_000L
    }
}
