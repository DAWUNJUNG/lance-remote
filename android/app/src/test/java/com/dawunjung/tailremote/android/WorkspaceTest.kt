package com.dawunjung.tailremote.android

import com.dawunjung.tailremote.android.Workspace.Box
import org.junit.Assert.assertEquals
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

    @Test fun laysPanesOut() {
        assertEquals(listOf(Box(0, 0, 100, 99), Box(0, 101, 100, 99)), Workspace.boxes(2, 100, 200, 2))
        assertEquals(listOf(Box(0, 0, 99, 100), Box(101, 0, 99, 100)), Workspace.boxes(2, 200, 100, 2))
        assertEquals(Box(101, 101, 99, 99), Workspace.boxes(4, 200, 200, 2)[3])
        assertEquals(listOf(Box(0, 0, 200, 100)), Workspace.boxes(1, 200, 100, 2))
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
