package com.dawunjung.tailremote.android

/** Open screens and which of them each pane shows. A pane may be empty; one pane is active. */
class Workspace<T : Any> {
    data class Box(val left: Int, val top: Int, val width: Int, val height: Int)

    private val recent = ArrayList<T>()
    val open = ArrayList<T>()
    var panes: List<T?> = listOf(null)
        private set
    var active = 0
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
    fun split(count: Int, fill: Int = count) {
        val focus = current
        val shown = (listOf(focus) + panes.filter { it != focus }).filterNotNull()
        val chosen = (shown + recent.reversed().filter { it !in shown }).take(minOf(count, fill)).sortedBy(open::indexOf)
        panes = chosen + List(count - chosen.size) { null }
        active = panes.indexOf(focus).coerceAtLeast(0)
    }

    private fun lastHidden(): T? = recent.lastOrNull { it !in panes }

    /** Hidden screens beyond [limit] running ones, longest unused first. */
    fun overLimit(limit: Int, running: (T) -> Boolean): List<T> {
        val live = recent.filter(running)
        return live.filter { it !in panes }.take((live.size - limit).coerceAtLeast(0))
    }

    companion object {
        /** Two panes sit side by side when wide and stack when tall; four make a grid. */
        fun boxes(count: Int, width: Int, height: Int, gap: Int): List<Box> {
            val columns = if (count == 4 || (count == 2 && width >= height)) 2 else 1
            val rows = count / columns
            val w = (width - gap * (columns - 1)) / columns
            val h = (height - gap * (rows - 1)) / rows
            return List(count) { Box((it % columns) * (w + gap), (it / columns) * (h + gap), w, h) }
        }
    }
}
