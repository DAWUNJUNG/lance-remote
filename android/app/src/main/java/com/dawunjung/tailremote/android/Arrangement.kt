package com.dawunjung.tailremote.android

/** How the panes share the screen: one of them by its number, or a cut into two parts. */
sealed interface Part

data class Pane(val number: Int) : Part

/** [beside]: left and right, otherwise one above the other; null follows the shape of the room. [share] of it belongs to [a]. */
data class Cut(val beside: Boolean?, val share: Float, val a: Part, val b: Part) : Part

enum class Side { LEFT, TOP, RIGHT, BOTTOM }

/** All functions return a new arrangement. Panes are numbered from 0 without gaps. */
object Arrangement {
    data class Box(val left: Int, val top: Int, val width: Int, val height: Int) {
        val right get() = left + width
        val bottom get() = top + height
    }

    /** The line between two parts. [path] leads to its cut: 'a' or 'b' for each step. [from] and [room] are where it may move. */
    data class Line(val path: String, val beside: Boolean, val box: Box, val from: Int, val room: Int)

    class Places(val panes: Map<Int, Box>, val lines: List<Line>)

    const val MAX = 6
    private const val LEAST = .1f

    /** Equal room for all: a row or a column of up to three, otherwise two in every row. */
    fun even(count: Int): Part {
        val panes = List(count.coerceAtLeast(1), ::Pane)
        return if (count < 4) line(null, panes) else line(false, panes.chunked(2) { line(true, it.toList()) })
    }

    private fun line(beside: Boolean?, parts: List<Part>): Part =
        if (parts.size == 1) parts[0] else Cut(beside, 1f / parts.size, parts[0], line(beside, parts.drop(1)))

    fun numbers(part: Part): List<Int> = when (part) {
        is Pane -> listOf(part.number)
        is Cut -> numbers(part.a) + numbers(part.b)
    }

    fun number(part: Part, change: (Int) -> Int): Part = when (part) {
        is Pane -> Pane(change(part.number))
        is Cut -> part.copy(a = number(part.a, change), b = number(part.b, change))
    }

    fun places(part: Part, width: Int, height: Int, gap: Int): Places {
        val panes = HashMap<Int, Box>()
        val lines = ArrayList<Line>()
        fun walk(part: Part, box: Box, path: String) {
            if (part is Pane) { panes[part.number] = box; return }
            part as Cut
            val beside = part.beside ?: (box.width >= box.height)
            val room = ((if (beside) box.width else box.height) - gap).coerceAtLeast(0)
            val first = Math.round(room * part.share)
            val from = if (beside) box.left else box.top
            lines += Line(path, beside, if (beside) Box(from + first, box.top, gap, box.height) else Box(box.left, from + first, box.width, gap), from, room)
            walk(part.a, if (beside) box.copy(width = first) else box.copy(height = first), path + 'a')
            walk(part.b, if (beside) Box(from + first + gap, box.top, room - first, box.height) else Box(box.left, from + first + gap, box.width, room - first), path + 'b')
        }
        walk(part, Box(0, 0, width, height), "")
        return Places(panes, lines)
    }

    fun share(part: Part, path: String, share: Float): Part = when {
        part !is Cut -> part
        path.isEmpty() -> part.copy(share = share.coerceIn(LEAST, 1 - LEAST))
        path[0] == 'a' -> part.copy(a = share(part.a, path.drop(1), share))
        else -> part.copy(b = share(part.b, path.drop(1), share))
    }

    /** Its neighbour takes the room. Null when it was the only one. The numbers stay. */
    fun without(part: Part, number: Int): Part? = when (part) {
        is Pane -> part.takeIf { it.number != number }
        is Cut -> {
            val a = without(part.a, number)
            val b = without(part.b, number)
            if (a != null && b != null) part.copy(a = a, b = b) else a ?: b
        }
    }

    /** Cuts the pane [at], or the whole screen when null, and puts [number] on that side. */
    fun beside(part: Part, at: Int?, side: Side, number: Int): Part {
        fun cut(old: Part): Part {
            val beside = side == Side.LEFT || side == Side.RIGHT
            return if (side == Side.LEFT || side == Side.TOP) Cut(beside, .5f, Pane(number), old) else Cut(beside, .5f, old, Pane(number))
        }
        return when {
            at == null -> cut(part)
            part is Pane -> if (part.number == at) cut(part) else part
            else -> (part as Cut).copy(a = beside(part.a, at, side, number), b = beside(part.b, at, side, number))
        }
    }

    /** As the monitors stand on the desk. Null when they overlap or cannot be told apart by straight cuts. */
    fun likeMonitors(monitors: List<Box?>): Part? {
        val boxes = monitors.map { it ?: return null }
        fun cut(those: List<Int>): Part? {
            if (those.size == 1) return Pane(those[0])
            for (beside in listOf(true, false)) {
                fun start(number: Int) = boxes[number].run { if (beside) left else top }
                fun end(number: Int) = boxes[number].run { if (beside) right else bottom }
                val sorted = those.sortedBy(::start)
                for (count in 1 until sorted.size) {
                    val (before, after) = sorted.take(count) to sorted.drop(count)
                    val line = before.maxOf(::end)
                    // Scaled monitors may overlap by a hair after rounding.
                    if (line > start(after[0]) + 2) continue
                    val a = cut(before) ?: continue
                    val b = cut(after) ?: continue
                    val first = start(sorted[0])
                    return Cut(beside, ((line - first).toFloat() / (sorted.maxOf(::end) - first)).coerceIn(LEAST, 1 - LEAST), a, b)
                }
            }
            return null
        }
        return if (boxes.isEmpty()) null else cut(boxes.indices.toList())
    }

    /** "r600 0 c500 1 -1": left and right with 60 percent for 0, and right of it 1 above a free place. */
    fun write(part: Part): String = when (part) {
        is Pane -> "${part.number}"
        is Cut -> "${when (part.beside) { null -> 'a'; true -> 'r'; false -> 'c' }}${Math.round(part.share * 1000)} ${write(part.a)} ${write(part.b)}"
    }

    fun read(text: String): Part? {
        val words = text.split(' ')
        if (words.size > MAX * 2 - 1) return null
        var at = 0
        fun next(): Part? {
            val word = words.getOrNull(at++) ?: return null
            word.toIntOrNull()?.let { return if (it >= -1) Pane(it) else null }
            val beside = when (word.firstOrNull()) { 'a' -> null; 'r' -> true; 'c' -> false; else -> return null }
            val share = word.drop(1).toIntOrNull() ?: return null
            return Cut(beside, (share / 1000f).coerceIn(LEAST, 1 - LEAST), next() ?: return null, next() ?: return null)
        }
        return next()?.takeIf { part -> at == words.size && numbers(part).filter { it >= 0 }.let { it.size == it.distinct().size } }
    }
}
