package com.dawunjung.tailremote.android

import android.content.Context
import android.content.SharedPreferences
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject

/** [display] is the monitor looked at last. */
data class SavedHost(val address: HostAddress, val name: String, val platform: String?, val display: String? = null)

object Settings {
    private lateinit var prefs: SharedPreferences

    fun init(context: Context) {
        prefs = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        openCode = null
    }

    /** `smart`, `swap` or `raw`, as the viewer names them. */
    var keymap: String
        get() = prefs.getString("keymap", null) ?: "smart"
        set(value) = prefs.edit { putString("keymap", value) }

    var capsHangul: Boolean
        get() = prefs.getBoolean("capsHangul", false)
        set(value) = prefs.edit { putBoolean("capsHangul", value) }

    /** What is typed stays readable above the keys. */
    var typedText: Boolean
        get() = prefs.getBoolean("typedText", true)
        set(value) = prefs.edit { putBoolean("typedText", value) }

    var nightMode: Int
        get() = prefs.getInt("nightMode", AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM)
        set(value) = prefs.edit { putInt("nightMode", value) }

    /** How often the notice about a kept connection was offered. */
    var noticeOffers: Int
        get() = prefs.getInt("noticeOffers", 0)
        set(value) = prefs.edit { putInt("noticeOffers", value) }

    var lastUpdateCheck: Long
        get() = prefs.getLong("lastUpdateCheck", 0)
        set(value) = prefs.edit { putLong("lastUpdateCheck", value) }

    /** New versions install themselves while the app is not used. */
    var autoUpdate: Boolean
        get() = prefs.getBoolean("autoUpdate", true)
        set(value) = prefs.edit { putBoolean("autoUpdate", value) }

    /** The card that asks for the one permission this needs was put away. */
    var autoUpdateAsked: Boolean
        get() = prefs.getBoolean("autoUpdateAsked", false)
        set(value) = prefs.edit { putBoolean("autoUpdateAsked", value) }

    var hosts: List<SavedHost>
        get() = runCatching {
            val rows = JSONArray(prefs.getString("hosts", "[]"))
            (0 until rows.length()).map { rows.getJSONObject(it) }.map {
                SavedHost(HostAddress(it.getString("host"), it.getInt("port")), it.getString("name"), it.optString("platform").ifEmpty { null }, it.optString("display").ifEmpty { null })
            }
        }.getOrDefault(emptyList())
        set(value) = prefs.edit {
            putString("hosts", JSONArray(value.map {
                JSONObject().put("host", it.address.host).put("port", it.address.port).put("name", it.name).put("platform", it.platform.orEmpty()).put("display", it.display.orEmpty())
            }).toString())
        }

    /** The screens last seen together: how many panes and which was active, then each as "origin, line break, monitor". */
    var layout: List<String>
        get() = lines("layout") ?: prefs.getString("layout", null)?.split('\t')?.map { it.trimEnd(' ') }.orEmpty() // as 2.5.103 and older wrote it
        set(value) = setLines("layout", value)

    /** What a widget on the home screen opens: its name, then screens as in [layout]. A name made from them begins with a line break. */
    fun widget(id: Int): List<String>? = lines("widget$id")
    fun setWidget(id: Int, widget: List<String>?) = setLines("widget$id", widget)

    // As JSON: Android's own file adds blanks to a text that ends with a line break.
    private fun lines(key: String): List<String>? = runCatching { JSONArray(prefs.getString(key, null)).let { all -> List(all.length(), all::getString) } }.getOrNull()
    private fun setLines(key: String, value: List<String>?) = prefs.edit { putString(key, value?.let { JSONArray(it).toString() }) }

    fun updateHost(address: HostAddress, change: (SavedHost) -> SavedHost) {
        hosts = hosts.map { if (it.address == address) change(it) else it }
    }

    /** The key row in order, and the person's own shortcuts; see [RowKeys]. */
    var keyRow: List<String>
        get() = prefs.getString("keyRow", null)?.let { RowKeys.clean(it.split(' ')) } ?: RowKeys.DEFAULT
        set(value) = prefs.edit { putString("keyRow", value.joinToString(" ")) }

    var shortcuts: List<String>
        get() = RowKeys.clean(prefs.getString("shortcuts", null).orEmpty().split(' '))
        set(value) = prefs.edit { putString("shortcuts", value.joinToString(" ")) }

    var padShown: Boolean
        get() = prefs.getBoolean("padShown", false)
        set(value) = prefs.edit { putBoolean("padShown", value) }

    /** Where the arrow pad floats, as a share of the free room. The viewer's own buttons are at the bottom right. */
    var padPlace: Pair<Float, Float>
        get() = Pair(prefs.getFloat("padX", 0.03f), prefs.getFloat("padY", 0.8f))
        set(value) = prefs.edit { putFloat("padX", value.first); putFloat("padY", value.second) }

    /** Small pictures of the last screen in the list. */
    var thumbnails: Boolean
        get() = prefs.getBoolean("thumbnails", true)
        set(value) = prefs.edit { putBoolean("thumbnails", value) }

    /** This phone may be controlled from other devices, by whoever has [phoneCode]. */
    var phoneHost: Boolean
        get() = prefs.getBoolean("phoneHost", false)
        set(value) = prefs.edit { putBoolean("phoneHost", value) }

    var phoneCode: String
        @Synchronized get() = openCode ?: run {
            val plain = prefs.getString("phoneCode", null) // until 2.5.109, and where the Keystore does not work
            val code = plain ?: prefs.getString("phoneCodeSealed", null)?.let(Sealed::open)
            if (plain != null) phoneCode = plain
            code.orEmpty().also { openCode = it }
        }
        @Synchronized set(value) {
            val sealed = Sealed.seal(value)
            prefs.edit { putString("phoneCodeSealed", sealed); putString("phoneCode", value.takeIf { sealed == null }) }
            openCode = value
        }
    private var openCode: String? = null

    /** The part of the settings the viewer needs, as JSON. */
    fun forViewer(language: String): String =
        JSONObject().put("keymap", keymap).put("capsHangul", capsHangul).put("typedText", typedText).put("lang", language).toString()
}
