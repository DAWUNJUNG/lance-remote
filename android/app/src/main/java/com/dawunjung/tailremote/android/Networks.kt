package com.dawunjung.tailremote.android

import android.content.Context
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Handler
import android.os.Looper

/**
 * Hears once about each real change: Wi-Fi to mobile, a new address, back online. All networks are watched,
 * because under Tailscale's VPN the default one stays the same when the Wi-Fi below it goes away.
 */
class Networks(context: Context, private val changed: () -> Unit) {
    private val connectivity = context.getSystemService(ConnectivityManager::class.java)
    private val main = Handler(Looper.getMainLooper())
    private val transports = sortedMapOf<String, String>()
    private val addresses = sortedMapOf<String, String>()
    private var filter = ChangeFilter()

    // One change arrives as several callbacks.
    private val settle = Runnable {
        if (filter.changed(transports.map { (id, kind) -> "$id $kind ${addresses[id]}" }.joinToString())) changed()
    }

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onCapabilitiesChanged(network: Network, now: NetworkCapabilities) {
            transports["$network"] = (KINDS.filter(now::hasTransport) + now.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)).toString()
            later()
        }
        override fun onLinkPropertiesChanged(network: Network, now: LinkProperties) {
            addresses["$network"] = now.linkAddresses.map { "$it" }.sorted().toString()
            later()
        }
        override fun onLost(network: Network) {
            transports.remove("$network")
            addresses.remove("$network")
            later()
        }
    }

    private fun later() {
        main.removeCallbacks(settle)
        main.postDelayed(settle, 300)
    }

    fun start() {
        filter = ChangeFilter()
        connectivity.registerNetworkCallback(NetworkRequest.Builder().removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN)
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build(), callback, main)
    }

    fun stop() {
        connectivity.unregisterNetworkCallback(callback)
        main.removeCallbacks(settle)
        transports.clear()
        addresses.clear()
    }

    private companion object {
        val KINDS = listOf(NetworkCapabilities.TRANSPORT_WIFI, NetworkCapabilities.TRANSPORT_CELLULAR, NetworkCapabilities.TRANSPORT_ETHERNET, NetworkCapabilities.TRANSPORT_VPN)
    }
}
