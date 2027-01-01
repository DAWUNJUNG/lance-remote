package com.dawunjung.tailremote.android

import android.content.Intent
import android.os.Bundle
import android.view.View
import android.widget.LinearLayout
import android.widget.RadioButton
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.appcompat.app.AppCompatActivity
import androidx.appcompat.app.AppCompatDelegate
import androidx.core.net.toUri
import androidx.core.os.LocaleListCompat
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import com.dawunjung.tailremote.android.databinding.ActivitySettingsBinding
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.google.android.material.materialswitch.MaterialSwitch
import com.google.android.material.radiobutton.MaterialRadioButton
import com.google.android.material.snackbar.Snackbar

class SettingsActivity : AppCompatActivity() {
    private lateinit var binding: ActivitySettingsBinding
    private val updater = Updater(this)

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

        heading(R.string.keyboard)
        choice(listOf(
            Option("smart", R.string.keymap_smart, R.string.keymap_smart_body),
            Option("swap", R.string.keymap_swap, R.string.keymap_swap_body),
            Option("raw", R.string.keymap_raw, R.string.keymap_raw_body),
        ), Settings.keymap) { Settings.keymap = it }
        switch(R.string.caps_hangul, R.string.caps_hangul_body, Settings.capsHangul) { Settings.capsHangul = it }
        note(R.string.keyboard_escape)

        heading(R.string.language)
        // Each by its own name, for someone who cannot read the language that is on.
        choice(listOf(Option("", R.string.follow_system)) + LANGUAGES.map { (code, name) -> Option(code, 0, literal = name) },
            if (AppCompatDelegate.getApplicationLocales().isEmpty) "" else getString(R.string.language_code)) {
            AppCompatDelegate.setApplicationLocales(LocaleListCompat.forLanguageTags(it))
        }

        heading(R.string.theme)
        choice(listOf(
            Option(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM, R.string.follow_system),
            Option(AppCompatDelegate.MODE_NIGHT_NO, R.string.theme_light),
            Option(AppCompatDelegate.MODE_NIGHT_YES, R.string.theme_dark),
        ), Settings.nightMode) {
            Settings.nightMode = it
            AppCompatDelegate.setDefaultNightMode(it)
        }

        heading(R.string.computers)
        switch(R.string.thumbnails, R.string.thumbnails_body, Settings.thumbnails) {
            Settings.thumbnails = it
            if (!it) Thumbnails(this).clear()
        }

        if (ScreensWidget.canPlace(this)) button(R.string.widget_make, getString(R.string.widget_body)) { WidgetActivity.start(this) }

        heading(R.string.phone_host)
        button(R.string.phone_host, getString(R.string.phone_host_body)) { startActivity(Intent(this, PhoneActivity::class.java)) }

        heading(R.string.about)
        note(R.string.about_body)
        button(R.string.check_update, getString(R.string.version, BuildConfig.VERSION_NAME)) {
            updater.check { worked ->
                if (updater.found != null) updater.offer()
                else Snackbar.make(binding.root, if (worked) R.string.up_to_date else R.string.update_check_failed, Snackbar.LENGTH_LONG).show()
            }
        }
        button(R.string.help, getString(R.string.help_body)) { Help(this).show() }
        button(R.string.licenses, getString(R.string.licenses_body)) { showLicenses() }
        button(R.string.source_code, "github.com/DAWUNJUNG/lance-version") {
            runCatching { startActivity(Intent(Intent.ACTION_VIEW, "https://github.com/DAWUNJUNG/lance-version".toUri())) }
        }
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

    private fun heading(@StringRes text: Int) = binding.list.addView(TextView(this).apply {
        setText(text)
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleSmall)
        setTextColor(getColor(R.color.primary))
        setPadding(dp(16), dp(24), dp(16), dp(4))
        ViewCompat.setAccessibilityHeading(this, true)
    })

    private fun note(@StringRes text: Int) = binding.list.addView(TextView(this).apply {
        setText(text)
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodyMedium)
        setTextColor(getColor(R.color.on_surface_variant))
        setPadding(dp(16), dp(8), dp(16), dp(8))
    })

    private fun row(title: String, body: String?, control: View?): View {
        val row = RowSettingBinding.inflate(layoutInflater, binding.list, true)
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body != null
        if (control != null) {
            // The whole row is the button; the control only shows the state.
            control.isClickable = false
            control.importantForAccessibility = View.IMPORTANT_FOR_ACCESSIBILITY_NO
            row.root.addView(control, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT))
        }
        return row.root
    }

    private fun <T> choice(options: List<Option<T>>, selected: T, pick: (T) -> Unit) {
        val buttons = ArrayList<Pair<View, RadioButton>>()
        fun mark(view: View) = buttons.forEach { (row, radio) ->
            radio.isChecked = row === view
            row.isSelected = row === view
        }
        for (option in options) {
            val radio = MaterialRadioButton(this)
            val view = row(option.literal ?: getString(option.title), option.body.takeIf { it != 0 }?.let(::getString), radio)
            buttons += view to radio
            view.setOnClickListener { mark(view); pick(option.value) }
        }
        mark(buttons[options.indexOfFirst { it.value == selected }.coerceAtLeast(0)].first)
    }

    private fun switch(@StringRes title: Int, @StringRes body: Int, on: Boolean, change: (Boolean) -> Unit) {
        val switch = MaterialSwitch(this).apply { isChecked = on }
        val view = row(getString(title), getString(body), switch)
        view.isSelected = on
        view.setOnClickListener {
            switch.isChecked = !switch.isChecked
            view.isSelected = switch.isChecked
            change(switch.isChecked)
        }
    }

    private fun button(@StringRes title: Int, body: String, action: () -> Unit) = row(getString(title), body, null).setOnClickListener { action() }
}
