package com.dawunjung.tailremote.android

import android.net.NetworkCapabilities

/** A network as the system describes it: its [transports] (`NetworkCapabilities.TRANSPORT_*`) and whether it reaches the internet. */
data class Link(val transports: List<Int>, val validated: Boolean)

/**
 * The networks that connections can run over. Android keeps the mobile network for half a minute after the Wi-Fi
 * is back and then drops it; nothing runs over it by then, so its end is not a change.
 */
fun <K> inUse(links: Map<K, Link>): Map<K, Link> {
    val mobile = listOf(NetworkCapabilities.TRANSPORT_CELLULAR)
    val better = links.values.any { it.validated && (NetworkCapabilities.TRANSPORT_WIFI in it.transports || NetworkCapabilities.TRANSPORT_ETHERNET in it.transports) && NetworkCapabilities.TRANSPORT_VPN !in it.transports }
    return if (better) links.filterValues { it.transports != mobile } else links
}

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
