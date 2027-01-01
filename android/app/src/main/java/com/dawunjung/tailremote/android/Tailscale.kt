package com.dawunjung.tailremote.android

import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import androidx.core.net.toUri
import java.net.InetAddress
import java.net.NetworkInterface
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** What the phone itself can tell about Tailscale: installed or not, and whether its VPN is up. */
object Tailscale {
    enum class State { MISSING, OFF, ON }

    private const val PACKAGE = "com.tailscale.ipn"
    private lateinit var app: Context

    fun init(context: Context) { app = context.applicationContext }

    fun state(context: Context): State {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION") // The callback replacement cannot answer "right now".
        val up = connectivity.allNetworks.any { network ->
            connectivity.getNetworkCapabilities(network)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true &&
                connectivity.getLinkProperties(network)?.linkAddresses.orEmpty().any { isTailscale(it.address) }
        }
        return when {
            up -> State.ON
            context.packageManager.getLaunchIntentForPackage(PACKAGE) != null -> State.OFF
            else -> State.MISSING
        }
    }

    /** `tail1234.ts.net`, which Tailscale's VPN adds to the names the phone looks up. */
    fun tailnet(context: Context): String? {
        val connectivity = context.getSystemService(ConnectivityManager::class.java)
        @Suppress("DEPRECATION")
        return connectivity.allNetworks.firstNotNullOfOrNull { tailnetOf(connectivity.getLinkProperties(it)?.domains) }
    }

    fun tailnetOf(domains: String?): String? = domains?.lowercase()?.split(',', ' ')?.map { it.trim('.') }?.firstOrNull { it.endsWith(".ts.net") }

    /** 100.64.0.0/10 and fd7a:115c:a1e0::/48. */
    fun isTailscale(address: InetAddress): Boolean {
        val bytes = address.address.map { it.toInt() and 0xff }
        return if (bytes.size == 4) bytes[0] == 100 && bytes[1] in 64..127
        else bytes.take(6) == listOf(0xfd, 0x7a, 0x11, 0x5c, 0xa1, 0xe0)
    }

    /**
     * Whether a name leads to a device of Tailscale and nowhere else. Asks the network, and only while Tailscale's VPN
     * is up: then that answers for its names, and no Wi-Fi can give one answer here and another to the connection.
     */
    fun leadsInside(host: String) = BuildConfig.PHONE_DOOR.isNotEmpty() || state(app) == State.ON && runCatching { InetAddress.getAllByName(host) }.getOrNull()?.takeIf { it.isNotEmpty() }?.all(::isTailscale) == true

    /** Whether a name of the tailnet is this phone itself, which its computers list like any other. */
    suspend fun isThisPhone(host: String) = withContext(Dispatchers.IO) {
        runCatching { InetAddress.getAllByName(host).any { NetworkInterface.getByInetAddress(it) != null } }.getOrDefault(false)
    }

    fun open(context: Context) {
        val intent = context.packageManager.getLaunchIntentForPackage(PACKAGE)
            ?: Intent(Intent.ACTION_VIEW, "https://tailscale.com/download/android".toUri())
        runCatching { context.startActivity(intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }
}
