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
    private enum class Topic(val title: Int, val steps: Int) {
        NO_ANSWER(R.string.help_no_answer, R.array.help_no_answer_steps),
        TAILSCALE(R.string.help_tailscale, R.array.help_tailscale_steps),
        UNSTABLE(R.string.help_unstable, R.array.help_unstable_steps),
        BUSY(R.string.help_busy, R.array.help_busy_steps),
        CERTIFICATE(R.string.help_certificate, R.array.help_certificate_steps),
    }

    fun show() {
        val sheet = Sheet(activity, activity.getString(R.string.help))
        sheet.note(activity.getString(diagnosis(activity)))
        for (topic in Topic.entries) sheet.row(activity.getString(topic.title)) { steps(topic) }
        sheet.row(activity.getString(R.string.log), activity.getString(R.string.log_body)) { log() }
        sheet.show()
    }

    private fun steps(topic: Topic) {
        val sheet = Sheet(activity, activity.getString(topic.title))
        activity.resources.getStringArray(topic.steps).forEachIndexed { index, step -> sheet.note("${index + 1}. $step") }
        if (topic == Topic.TAILSCALE) sheet.button(if (Tailscale.state(activity) == Tailscale.State.MISSING) R.string.get_tailscale else R.string.open_tailscale) { Tailscale.open(activity) }
        sheet.button(R.string.back, quiet = true) { sheet.dismiss(); show() }
        sheet.show()
    }

    private fun log() {
        val text = report(activity)
        val sheet = Sheet(activity, activity.getString(R.string.log))
        sheet.note(activity.getString(R.string.log_privacy))
        sheet.button(R.string.share) {
            activity.startActivity(Intent.createChooser(Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text), null))
        }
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
