package com.dawunjung.tailremote.android

/**
 * What happened to the connections, for someone who helps. Nothing in it names a computer, a network or a
 * person: computers are numbered, and only fixed texts and the kind of an error are kept.
 */
// ponytail: gone when Android ends the app; keep it in a file if people report trouble the day after.
object ConnectionLog {
    data class Entry(val time: Long, val what: Int, val computer: Int?, val detail: String?)

    private const val KEPT = 200
    private const val WINDOW = 10 * 60_000L
    private val DETAIL = Regex("[A-Za-z0-9 .+]{1,60}")
    private val entries = ArrayDeque<Entry>()
    private val computers = ArrayList<HostAddress>()

    @Synchronized fun add(what: Int, address: HostAddress? = null, detail: String? = null, now: Long = System.currentTimeMillis()) {
        val number = address?.let { computers.indexOf(it).takeIf { at -> at >= 0 } ?: computers.size.also { _ -> computers += address } }?.plus(1)
        val entry = Entry(now, what, number, detail?.takeIf(DETAIL::matches))
        // A computer that is off says so at every refresh.
        if (entries.lastOrNull { it.computer == number }?.copy(time = now) == entry) return
        if (entries.size == KEPT) entries.removeFirst()
        entries += entry
    }

    @Synchronized fun all(): List<Entry> = entries.toList()

    /** Three drops within ten minutes: the way there is shaky, not the computer. */
    fun isUnstable(now: Long = System.currentTimeMillis()) = all().count { it.what == R.string.log_dropped && now - it.time < WINDOW } >= 3
}
