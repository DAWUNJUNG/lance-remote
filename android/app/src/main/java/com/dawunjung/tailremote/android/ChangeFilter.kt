package com.dawunjung.tailremote.android

/**
 * Tells a new network from one that only reported itself again: Android repeats identical callbacks. The first
 * report is where things stand, not a change. Rules from Orca Mobile's connection-revival-triggers.ts (MIT).
 */
class ChangeFilter {
    private var seeded = false
    private var last = ""

    /** [now] describes every network there is; empty when offline. True when connections should be checked. */
    fun changed(now: String): Boolean {
        val news = seeded && now != last && now.isNotEmpty()
        seeded = true
        last = now
        return news
    }
}
