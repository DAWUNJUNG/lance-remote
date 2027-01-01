package com.dawunjung.tailremote.android

/** Open screens and which of them each pane shows. A pane may be empty; one pane is active. */
class Workspace<T : Any> {
    private val recent = ArrayList<T>()
    val open = ArrayList<T>()
    var panes: List<T?> = listOf(null)
        private set
    var active = 0
        private set
    var arrangement: Part = Pane(0)
        private set
    val current: T? get() = panes[active]

    fun add(item: T) {
        open.add(item)
        val empty = panes.indexOf(null)
        if (panes[active] != null && empty >= 0) active = empty
        show(item)
    }

    /** Selecting something already on screen moves the focus there; otherwise it takes the active pane. */
    fun show(item: T) {
        val there = panes.indexOf(item)
        if (there >= 0) active = there else panes = panes.mapIndexed { index, old -> if (index == active) item else old }
        recent.remove(item)
        recent.add(item)
    }

    fun activate(pane: Int) {
        active = pane.coerceIn(panes.indices)
        current?.let(::show)
    }

    fun close(item: T) {
        open.remove(item)
        recent.remove(item)
        val pane = panes.indexOf(item)
        if (pane >= 0) panes = panes.mapIndexed { index, old -> if (index == pane) lastHidden() else old }
        if (current == null) panes.indexOfFirst { it != null }.takeIf { it >= 0 }?.let { active = it }
    }

    /** More panes fill up with the screens used last; fewer keep the active one. Panes follow the tabs' order. Those beyond [fill] stay empty. */
    fun split(count: Int, fill: Int = count, beside: Boolean? = null) {
        val focus = current
        val shown = (listOf(focus) + panes.filter { it != focus }).filterNotNull()
        val chosen = (shown + recent.reversed().filter { it !in shown }).take(minOf(count, fill)).sortedBy(open::indexOf)
        panes = chosen + List(count - chosen.size) { null }
        active = panes.indexOf(focus).coerceAtLeast(0)
        arrangement = Arrangement.even(count).let { if (count == 2 && it is Cut) it.copy(beside = beside) else it }
    }

    /** Each number in [plan] stands for one of [items]; others are empty panes. */
    fun arrange(plan: Part, items: List<T?>) {
        panes = Arrangement.numbers(plan).map(items::getOrNull)
        var number = 0
        arrangement = Arrangement.number(plan) { number++ }
        active = panes.indexOfFirst { it != null }.coerceAtLeast(0)
        panes.filterNotNull().reversed().forEach(::show)
    }

    /** What [arrange] takes, with numbers out of [open]. */
    fun plan(): Part = Arrangement.number(arrangement) { pane -> panes[pane]?.let(open::indexOf) ?: -1 }

    /**
     * Puts a screen where it was dropped: on a [side] of a pane, of everything when [pane] is null, or
     * without a side in the pane itself, whose screen then goes where the other came from.
     */
    fun move(item: T, pane: Int?, side: Side?) {
        val from = panes.indexOf(item)
        if (side == null) {
            if (pane == null) return
            val there = panes[pane]
            panes = panes.mapIndexed { index, old -> if (index == pane) item else if (index == from) there else old }
        } else if (from < 0) {
            arrangement = Arrangement.beside(arrangement, pane, side, panes.size)
            panes = panes + item
        } else {
            if (pane == from) return
            arrangement = Arrangement.beside(Arrangement.without(arrangement, from) ?: return, pane, side, from)
        }
        show(item)
    }

    fun share(path: String, share: Float) {
        arrangement = Arrangement.share(arrangement, path, share)
    }

    /** Takes a place away; the screen in it stays open. */
    fun remove(pane: Int) {
        val rest = Arrangement.without(arrangement, pane) ?: return
        val focus = current
        arrangement = Arrangement.number(rest) { if (it > pane) it - 1 else it }
        panes = panes.filterIndexed { index, _ -> index != pane }
        active = (if (focus == null) panes.indexOfFirst { it != null } else panes.indexOf(focus)).coerceAtLeast(0)
    }

    private fun lastHidden(): T? = recent.lastOrNull { it !in panes }

    /** Hidden screens beyond [limit] running ones, longest unused first. */
    fun overLimit(limit: Int, running: (T) -> Boolean): List<T> {
        val live = recent.filter(running)
        return live.filter { it !in panes }.take((live.size - limit).coerceAtLeast(0))
    }
}
