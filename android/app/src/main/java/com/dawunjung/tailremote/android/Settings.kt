package com.dawunjung.tailremote.android

import android.content.Context
import android.content.SharedPreferences
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject

data class SavedHost(val address: HostAddress, val name: String, val platform: String?)

object Settings {
    private lateinit var prefs: SharedPreferences

    fun init(context: Context) {
        prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    }

    /** `smart`, `swap` or `raw`, as the viewer names them. */
    var keymap: String
        get() = prefs.getString("keymap", null) ?: "smart"
        set(value) = prefs.edit { putString("keymap", value) }

    var capsHangul: Boolean
        get() = prefs.getBoolean("capsHangul", false)
        set(value) = prefs.edit { putBoolean("capsHangul", value) }

    var nightMode: Int
        get() = prefs.getInt("nightMode", AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM)
        set(value) = prefs.edit { putInt("nightMode", value) }

    var lastUpdateCheck: Long
        get() = prefs.getLong("lastUpdateCheck", 0)
        set(value) = prefs.edit { putLong("lastUpdateCheck", value) }

    var hosts: List<SavedHost>
        get() = runCatching {
            val rows = JSONArray(prefs.getString("hosts", "[]"))
            (0 until rows.length()).map { rows.getJSONObject(it) }.map {
                SavedHost(HostAddress(it.getString("host"), it.getInt("port")), it.getString("name"), it.optString("platform").ifEmpty { null })
            }
        }.getOrDefault(emptyList())
        set(value) = prefs.edit {
            putString("hosts", JSONArray(value.map {
                JSONObject().put("host", it.address.host).put("port", it.address.port).put("name", it.name).put("platform", it.platform.orEmpty())
            }).toString())
        }

    /** The part of the settings the viewer needs, as JSON. */
    fun forViewer(language: String): String =
        JSONObject().put("keymap", keymap).put("capsHangul", capsHangul).put("lang", language).toString()
}
