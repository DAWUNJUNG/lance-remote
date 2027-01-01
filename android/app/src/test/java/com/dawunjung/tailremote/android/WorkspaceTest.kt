package com.dawunjung.tailremote.android

import com.dawunjung.tailremote.android.Arrangement.Box
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class WorkspaceTest {
    private val space = Workspace<String>()

    @Test fun splitsAndRejoins() {
        space.add("a"); space.add("b"); space.add("c")
        assertEquals(listOf<String?>("c"), space.panes)
        space.split(2)
        assertEquals(listOf<String?>("b", "c"), space.panes)
        assertEquals("c", space.current)
        space.show("b")
        assertEquals(0, space.active)
        space.show("a")
        assertEquals(listOf<String?>("a", "c"), space.panes)
        space.split(1)
        assertEquals(listOf<String?>("a"), space.panes)
        space.split(4)
        assertEquals(listOf("a", "b", "c", null), space.panes)
        assertEquals("a", space.current)
    }

    @Test fun fillsEmptyPanesFirst() {
        space.add("a"); space.split(2); space.add("b")
        assertEquals(listOf<String?>("a", "b"), space.panes)
        assertEquals("b", space.current)
    }

    @Test fun closingShowsAnotherScreen() {
        space.add("a"); space.add("b")
        space.close("b")
        assertEquals("a", space.current)
        space.split(2)
        space.close("a")
        assertEquals(listOf<String?>(null, null), space.panes)
    }

    @Test fun parksTheLongestUnusedHiddenScreens() {
        for (name in listOf("a", "b", "c", "d")) space.add(name)
        assertEquals(listOf("a", "b"), space.overLimit(2) { true })
        assertEquals(listOf("b"), space.overLimit(2) { it != "a" })
        assertEquals(emptyList<String>(), space.overLimit(4) { true })
    }

    private fun boxes(part: Part, width: Int, height: Int) = Arrangement.places(part, width, height, 2).panes.toSortedMap().values.toList()

    @Test fun laysPanesOut() {
        assertEquals(listOf(Box(0, 0, 100, 99), Box(0, 101, 100, 99)), boxes(Arrangement.even(2), 100, 200))
        assertEquals(listOf(Box(0, 0, 99, 100), Box(101, 0, 99, 100)), boxes(Arrangement.even(2), 200, 100))
        assertEquals(Box(101, 101, 99, 99), boxes(Arrangement.even(4), 200, 200)[3])
        assertEquals(listOf(Box(0, 0, 200, 100)), boxes(Arrangement.even(1), 200, 100))
        assertEquals(listOf(101, 100, 99), boxes(Arrangement.even(3), 304, 50).map { it.width })
        assertEquals(listOf(101, 100, 99), boxes(Arrangement.even(3), 50, 304).map { it.height })
        assertEquals(Pane(0), Arrangement.even(0))
        assertEquals(listOf(0, 1, 2, 3, 4), Arrangement.numbers(Arrangement.even(5)))
    }

    @Test fun aScreenGoesWhereItIsDropped() {
        for (name in listOf("a", "b", "c")) space.add(name)
        space.split(2) // b beside c
        space.move("c", 0, null)
        assertEquals(listOf<String?>("c", "b"), space.panes)
        assertEquals("c", space.current)
        space.move("a", 1, Side.TOP) // was only a tab
        assertEquals(listOf<String?>("c", "b", "a"), space.panes)
        assertEquals("a500 0 c500 2 1", Arrangement.write(space.arrangement))
        assertEquals("a", space.current)
        space.move("c", null, Side.BOTTOM) // below everything
        assertEquals("c500 c500 2 1 0", Arrangement.write(space.arrangement))
        space.move("c", 0, Side.LEFT) // on itself
        assertEquals("c500 c500 2 1 0", Arrangement.write(space.arrangement))
        space.share("a", .7f); space.share("", 5f)
        assertEquals("c900 c700 2 1 0", Arrangement.write(space.arrangement))
        space.move("b", 2, null)
        assertEquals(listOf<String?>("c", "a", "b"), space.panes)
        space.remove(0)
        assertEquals("c700 1 0", Arrangement.write(space.arrangement))
        assertEquals(listOf<String?>("a", "b"), space.panes)
        assertEquals("b", space.current)
        assertEquals(listOf("a", "b", "c"), space.open)
    }

    @Test fun comesBackAsItWasLeft() {
        for (name in listOf("a", "b", "c")) space.add(name)
        space.split(2)
        space.move("a", 1, Side.RIGHT)
        space.close("b")
        val plan = Arrangement.write(space.plan())
        assertEquals("a500 -1 r500 1 0", plan)
        assertEquals("for a widget, without the free place", "r500 1 0", Arrangement.write(Arrangement.without(space.plan(), -1)!!))
        assertNull(Arrangement.without(Pane(-1), -1))
        val again = Workspace<String>()
        listOf("a", "c").forEach(again::add)
        again.arrange(Arrangement.read(plan)!!, again.open)
        assertEquals(space.panes, again.panes)
        assertEquals(space.arrangement, again.arrangement)
        assertEquals("c", again.current)
        for (bad in listOf("", "r500", "r500 0", "r500 0 1 2", "r500 0 0", "x500 0 1", "0 1", "-2", "r 0 1", "r500 ".repeat(30) + "0 1")) assertNull(bad, Arrangement.read(bad))
    }

    @Test fun monitorsStandAsOnTheDesk() {
        fun plan(vararg boxes: Box?) = Arrangement.likeMonitors(boxes.toList())?.let(Arrangement::write)
        assertEquals("r750 1 0", plan(Box(0, 0, 1000, 2000), Box(-3000, 100, 3000, 1500)))
        // Two beside each other, a wide one below both.
        assertEquals("c500 r500 0 1 2", plan(Box(0, 0, 1000, 800), Box(1000, 0, 1000, 800), Box(0, 800, 2000, 800)))
        assertEquals("rounded", "r501 0 1", plan(Box(0, 0, 1001, 800), Box(1000, 0, 1000, 800)))
        assertNull("mirrored", plan(Box(0, 0, 1000, 800), Box(0, 0, 1000, 800)))
        assertNull("an older host", plan(Box(0, 0, 1000, 800), null))
    }

    @Test fun aWidgetsScreensHaveThePanesToThemselves() {
        val space = Workspace<String>()
        for (item in listOf("other", "a", "b", "c")) space.add(item)
        space.show("other")
        space.split(1)
        listOf("c", "b", "a").forEach(space::show)
        space.split(4, 3)
        assertEquals(listOf("a", "b", "c", null), space.panes)
        assertEquals("a", space.current)
        space.split(2, 3)
        assertEquals("a", space.current)
        assertEquals(listOf("other", "a", "b", "c"), space.open)
    }
}
