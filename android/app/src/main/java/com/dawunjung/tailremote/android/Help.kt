package com.dawunjung.tailremote.android

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.ConnectivityManager
import android.os.Build
import android.widget.TextView
import androidx.annotation.StringRes
import androidx.webkit.WebViewCompat
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/** What to do when it does not work, in steps, and a record to show someone who helps. */
class Help(private val activity: Activity) {
    /** Each with the one button that helps from the phone. */
    private enum class Topic(val title: Int, val steps: Int, val button: Int, val fix: (Activity) -> Unit) {
        GESTURES(R.string.help_gestures, R.array.help_gestures_steps, 0, {}),
        NO_ANSWER(R.string.help_no_answer, R.array.help_no_answer_steps, R.string.try_again, ::tryAgain),
        TAILSCALE(R.string.help_tailscale, R.array.help_tailscale_steps, R.string.open_tailscale, Tailscale::open),
        NOT_INSTALLED(R.string.help_not_installed, R.array.help_not_installed_steps, R.string.send_link, Help::shareInstallLink),
        UNSTABLE(R.string.help_unstable, R.array.help_unstable_steps, R.string.open_wifi, { open(it, android.provider.Settings.ACTION_WIFI_SETTINGS) }),
        BUSY(R.string.help_busy, R.array.help_busy_steps, R.string.try_again, ::tryAgain),
        CERTIFICATE(R.string.help_certificate, R.array.help_certificate_steps, R.string.open_date, { open(it, android.provider.Settings.ACTION_DATE_SETTINGS) }),
    }

    fun show() {
        val sheet = Sheet(activity, activity.getString(R.string.help))
        val found = diagnosis(activity)
        sheet.note(activity.getString(found))
        if (found == R.string.diagnosis_missing || found == R.string.diagnosis_off) sheet.button(tailscaleButton()) { Tailscale.open(activity) }
        if (found == R.string.diagnosis_offline) sheet.button(R.string.open_wifi) { open(activity, android.provider.Settings.ACTION_WIFI_SETTINGS) }
        for (topic in Topic.entries) sheet.row(activity.getString(topic.title)) { steps(topic) }
        sheet.row(activity.getString(R.string.log), activity.getString(R.string.log_body)) { log() }
        sheet.show()
    }

    private fun steps(topic: Topic) {
        val sheet = Sheet(activity, activity.getString(topic.title))
        activity.resources.getStringArray(topic.steps).forEachIndexed { index, step -> sheet.note(if (topic == Topic.GESTURES) step else "${index + 1}. $step") }
        if (topic.button != 0) sheet.button(if (topic == Topic.TAILSCALE) tailscaleButton() else topic.button) { sheet.dismiss(); topic.fix(activity) }
        sheet.button(R.string.back, quiet = true) { sheet.dismiss(); show() }
        sheet.show()
    }

    private fun tailscaleButton() = if (Tailscale.state(activity) == Tailscale.State.MISSING) R.string.get_tailscale else R.string.open_tailscale

    private fun log() {
        val text = report(activity)
        val sheet = Sheet(activity, activity.getString(R.string.log))
        sheet.note(activity.getString(R.string.log_privacy))
        sheet.button(R.string.share) { share(activity, text) }
        sheet.button(R.string.copy, quiet = true) {
            activity.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(null, text))
            sheet.dismiss()
        }
        sheet.add(TextView(activity).apply {
            this.text = text
            setTextIsSelectable(true)
            setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_BodySmall)
            setTextColor(activity.getColor(R.color.on_surface_variant))
        }, side = 16, top = 8)
        sheet.show()
    }

    companion object {
        fun shareInstallLink(activity: Activity) = share(activity, "${BuildConfig.RELEASES}/latest")

        private fun share(activity: Activity, text: String) =
            activity.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))

        private fun open(activity: Activity, screen: String) {
            runCatching { activity.startActivity(Intent(screen)) }
        }

        // From the settings, going back to the list asks every computer again.
        private fun tryAgain(activity: Activity) = if (activity is MainActivity) activity.tryAgain() else activity.finish()

        @StringRes fun diagnosis(context: Context): Int = when {
            context.getSystemService(ConnectivityManager::class.java).activeNetwork == null -> R.string.diagnosis_offline
            Tailscale.state(context) == Tailscale.State.MISSING -> R.string.diagnosis_missing
            Tailscale.state(context) == Tailscale.State.OFF -> R.string.diagnosis_off
            ConnectionLog.isUnstable() -> R.string.diagnosis_unstable
            else -> R.string.diagnosis_fine
        }

        fun report(context: Context): String = buildString {
            val webView = WebViewCompat.getCurrentWebViewPackage(context)?.versionName ?: "-"
            appendLine("${context.getString(R.string.app_name)} ${BuildConfig.VERSION_NAME} · Android ${Build.VERSION.RELEASE} · WebView $webView")
            appendLine(SimpleDateFormat("yyyy-MM-dd HH:mm:ss Z", Locale.ROOT).format(Date()))
            appendLine(context.getString(diagnosis(context)))
            appendLine()
            val time = SimpleDateFormat("HH:mm:ss", Locale.ROOT)
            for (entry in ConnectionLog.all()) appendLine(listOfNotNull(time.format(Date(entry.time)),
                entry.computer?.let { context.getString(R.string.log_computer, it) }, context.getString(entry.what), entry.detail).joinToString(" · "))
        }
    }
}
