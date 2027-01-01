package com.dawunjung.tailremote.android

import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.net.toUri
import androidx.core.os.LocaleListCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.updatePadding
import com.dawunjung.tailremote.android.databinding.ActivitySettingsBinding
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.google.android.material.card.MaterialCardView
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.snackbar.Snackbar

class SettingsActivity : AppCompatActivity() {
    private lateinit var binding: ActivitySettingsBinding
    private val updater = Updater(this)
    private var renewAutoUpdate: (Boolean) -> Unit = {}

    /** On without Android's permission would be a switch that lies. Before Android 12 every update is confirmed. */
    private fun updatesItself() = Settings.autoUpdate && (Build.VERSION.SDK_INT < 31 || packageManager.canRequestPackageInstalls())

    override fun onResume() {
        super.onResume()
        renewAutoUpdate(updatesItself())
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        binding = ActivitySettingsBinding.inflate(layoutInflater)
        setContentView(binding.root)
        fillWindow()
        binding.toolbar.setNavigationOnClickListener { finish() }
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
            view.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = bars.bottom)
            WindowInsetsCompat.CONSUMED
        }

        group(R.string.keyboard)
        choice(R.string.mac_keys, listOf(
            Option("smart", R.string.keymap_smart, R.string.keymap_smart_body),
            Option("swap", R.string.keymap_swap, R.string.keymap_swap_body),
            Option("raw", R.string.keymap_raw, R.string.keymap_raw_body),
        ), { Settings.keymap }) { Settings.keymap = it }
        switch(R.string.caps_hangul, R.string.caps_hangul_body, Settings.capsHangul) { Settings.capsHangul = it }
        button(R.string.keyboard_escape_title, getString(R.string.keyboard_escape_body)) {
            Sheet(this, getString(R.string.keyboard_escape_title)).apply { note(getString(R.string.keyboard_escape)) }.show()
        }

        group(R.string.screen)
        // Each by its own name, for someone who cannot read the language that is on.
        choice(R.string.language, listOf(Option("", R.string.follow_system)) + LANGUAGES.map { (code, name) -> Option(code, 0, literal = name) },
            { if (AppCompatDelegate.getApplicationLocales().isEmpty) "" else getString(R.string.language_code) }) {
            AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(it))
        }
        choice(R.string.theme, listOf(
            Option(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM, R.string.follow_system),
            Option(AppCompatDelegate.MODE_NIGHT_NO, R.string.theme_light),
            Option(AppCompatDelegate.MODE_NIGHT_YES, R.string.theme_dark),
        ), { Settings.nightMode }) {
            Settings.nightMode = it
            AppCompatDelegate.setDefaultNightMode(it)
        }
        switch(R.string.thumbnails, R.string.thumbnails_body, Settings.thumbnails) {
            Settings.thumbnails = it
            if (!it) Thumbnails(this).clear()
        }
        if (ScreensWidget.canPlace(this)) button(R.string.widget_make, getString(R.string.widget_body)) { WidgetActivity.start(this) }

        group(null)
        button(R.string.phone_host, getString(R.string.phone_host_body)) {
            if (BuildConfig.PHONE_HOST) startActivity(Intent(this, PhoneActivity::class.java)) else otherEdition()
        }

        group(R.string.updates)
        renewAutoUpdate = switch(R.string.auto_update, R.string.auto_update_body, updatesItself()) {
            Settings.autoUpdate = it
            UpdateJob.schedule(this)
            if (it && !packageManager.canRequestPackageInstalls()) updater.allow()
        }
        button(R.string.check_update, getString(R.string.version, BuildConfig.VERSION_NAME)) {
            updater.check { worked ->
                if (updater.found != null) updater.offer()
                else Snackbar.make(binding.root, if (worked) R.string.up_to_date else R.string.update_check_failed, Snackbar.LENGTH_LONG).show()
            }
        }

        group(R.string.about)
        button(R.string.help, getString(R.string.help_body)) { Help(this).show() }
        button(R.string.licenses, getString(R.string.licenses_body)) { showLicenses() }
        button(R.string.source_code, "github.com/DAWUNJUNG/lance-remote") { browse("https://github.com/DAWUNJUNG/lance-remote") }
        binding.list.addView(TextView(this).apply {
            setText(R.string.about_body)
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodySmall)
            setTextColor(getColor(R.color.on_surface_variant))
            setPadding(dp(16), dp(12), dp(16), dp(8))
        })
    }

    private fun browse(url: String) = runCatching { startActivity(Intent(Intent.ACTION_VIEW, url.toUri())) }

    /** This build has no accessibility service. It does not fetch the one that has: the person decides that outside. */
    private fun otherEdition() {
        val sheet = Sheet(this, getString(R.string.phone_edition))
        sheet.note(getString(R.string.phone_edition_body))
        sheet.button(R.string.open_downloads) { sheet.dismiss(); browse("${BuildConfig.RELEASES}/latest") }
        sheet.button(R.string.close, quiet = true) { sheet.dismiss() }
        sheet.show()
    }

    companion object {
        val LANGUAGES = listOf("en" to "English", "ko" to "한국어", "ja" to "日本語", "zh-Hans" to "简体中文", "zh-Hant" to "繁體中文")
    }

    private fun showLicenses() {
        val sheet = Sheet(this, getString(R.string.licenses))
        sheet.add(TextView(this).apply {
            text = assets.open("licenses.txt").bufferedReader().use { it.readText() }
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodySmall)
            setTextColor(getColor(R.color.on_surface_variant))
            setTextIsSelectable(true)
        }, side = 16)
        sheet.show()
    }

    private class Option<T>(val value: T, @StringRes val title: Int, @StringRes val body: Int = 0, val literal: String? = null)

    private lateinit var rows: LinearLayout

    /** What belongs together lies on one card. */
    private fun group(@StringRes text: Int?) {
        if (text == null) binding.list.addView(View(this), LinearLayout.LayoutParams(0, binding.list.dp(16)))
        else binding.list.addView(TextView(this).apply {
            setText(text)
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleSmall)
            setTextColor(getColor(R.color.on_surface_variant))
            setPadding(dp(16), dp(20), dp(16), dp(8))
            ViewCompat.setAccessibilityHeading(this, true)
        })
        rows = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
        binding.list.addView(MaterialCardView(this).apply {
            setCardBackgroundColor(getColor(R.color.card))
            radius = dp(20).toFloat()
            cardElevation = 0f
            strokeWidth = 0
            addView(rows)
        })
    }

    private fun row(title: String, body: String, control: View?): RowSettingBinding {
        val row = RowSettingBinding.inflate(layoutInflater, rows, true)
        row.title.text = title
        row.body.text = body
        if (control is MaterialSwitch) {
            // The whole row is the button; the control only shows the state.
            control.isClickable = false
            control.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
        }
        row.root.addView(control ?: ImageView(this).apply {
            setImageResource(R.drawable.ic_chevron)
            alpha = 0.6f
        }, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        return row
    }

    /** The row says what is chosen; the choices come up in a sheet. */
    private fun <T> choice(@StringRes title: Int, options: List<Option<T>>, chosen: () -> T, pick: (T) -> Unit) {
        fun name(option: Option<T>) = option.literal ?: getString(option.title)
        fun current() = options.firstOrNull { it.value == chosen() } ?: options[0]
        val row = row(getString(title), name(current()), null)
        row.root.setOnClickListener {
            val sheet = Sheet(this, getString(title))
            for (option in options) sheet.row(name(option), option.body.takeIf { it != 0 }?.let(::getString), picked = option === current()) {
                pick(option.value)
                row.body.text = name(current())
            }
            sheet.show()
        }
    }

    private fun switch(@StringRes title: Int, @StringRes body: Int, on: Boolean, change: (Boolean) -> Unit): (Boolean) -> Unit {
        val switch = MaterialSwitch(this).apply { isChecked = on }
        val view = row(getString(title), getString(body), switch).root
        view.isSelected = on
        view.setOnClickListener {
            switch.isChecked = !switch.isChecked
            view.isSelected = switch.isChecked
            change(switch.isChecked)
        }
        return { switch.isChecked = it; view.isSelected = it }
    }

    private fun button(@StringRes title: Int, body: String, action: () -> Unit) = row(getString(title), body, null).root.setOnClickListener { action() }
}
