package com.dawunjung.tailremote.android

import org.json.JSONArray
import org.json.JSONObject

/** Answers of a computer's own API, reduced to checked values. */
data class HostInfo(val name: String?, val platform: String?, val displays: List<DisplayInfo>) {
    data class Peer(val address: HostAddress, val name: String, val platform: String?, val available: Boolean, val online: Boolean = true)

    companion object {
        private const val MAX_DISPLAYS = 16
        private const val MAX_PEERS = 64

        /** `/api/status`; null when the answer is not from a TailRemote host. */
        fun parseStatus(body: String): HostInfo? = runCatching {
            val json = JSONObject(body)
            val platform = cleanPlatform(json.opt("platform")) ?: return null
            HostInfo(cleanName(json.opt("name")), platform, parseDisplays(json.optJSONArray("displays")))
        }.getOrNull()

        /**
         * `/api/peers`. A computer may only introduce others of its own tailnet, so a hostile one cannot
         * put an outside address under a familiar name.
         */
        fun parsePeers(body: String, source: HostAddress): List<Peer> = runCatching {
            val rows = JSONArray(body)
            val tailnet = source.tailnet ?: return emptyList()
            (0 until minOf(rows.length(), MAX_PEERS)).mapNotNull { index ->
                val row = rows.optJSONObject(index) ?: return@mapNotNull null
                val address = HostAddress.parseOrNull(row.optString("url").ifEmpty { row.optString("dns") })
                    ?.takeIf { it.tailnet == tailnet && it != source } ?: return@mapNotNull null
                Peer(address, cleanName(row.opt("name")) ?: address.host.substringBefore('.'),
                    cleanPlatform(row.opt("os")), row.optBoolean("available"), row.optBoolean("online", true))
            }.distinctBy { it.address }
        }.getOrDefault(emptyList())

        fun parseDisplays(array: JSONArray?): List<DisplayInfo> {
            if (array == null) return emptyList()
            return (0 until minOf(array.length(), MAX_DISPLAYS)).mapNotNull { index ->
                val row = array.optJSONObject(index) ?: return@mapNotNull null
                val id = cleanId(row.opt("id")) ?: return@mapNotNull null
                // Windows has no name for a monitor and sends its device path.
                val name = cleanName(row.opt("name"))?.takeUnless { it == id }.orEmpty()
                DisplayInfo(id, name, row.optBoolean("primary"), row.optBoolean("isVirtual"), parsePlace(row.optJSONArray("place")))
            }.distinctBy { it.id }
        }

        private fun parsePlace(numbers: JSONArray?): Arrangement.Box? {
            if (numbers?.length() != 4) return null
            val (x, y, width, height) = List(4) { numbers.optInt(it, Int.MIN_VALUE) }
            return Arrangement.Box(x, y, width, height).takeIf { x in -100_000..100_000 && y in -100_000..100_000 && width in 1..100_000 && height in 1..100_000 }
        }

        fun cleanName(value: Any?): String? = (value as? String)
            ?.filterNot { it.isISOControl() || Character.getType(it) == Character.FORMAT.toInt() }
            ?.trim()?.take(60)?.ifEmpty { null }

        fun cleanPlatform(value: Any?): String? = (value as? String)?.lowercase()?.takeIf { it in setOf("macos", "windows", "linux", "android") }

        /** Display ids are numbers on macOS and short strings elsewhere. */
        fun cleanId(value: Any?): String? = when (value) {
            is Int, is Long -> value.toString()
            is String -> value.takeIf { it.length in 1..200 && it.none(Char::isISOControl) }
            else -> null
        }
    }
}
