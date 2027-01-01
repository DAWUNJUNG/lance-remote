package com.dawunjung.tailremote.android

import android.content.Intent
import android.content.pm.PackageInstaller
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.net.toUri
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withResumed
import com.google.android.material.button.MaterialButton
import com.google.android.material.progressindicator.LinearProgressIndicator
import com.google.android.material.snackbar.Snackbar
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/**
 * A new version as the person sees it: the list shows a card, one button fetches and installs. [UpdateJob] does
 * the same by itself while the app is not used. Create it with the activity, for the permission's answer.
 */
class Updater(private val activity: AppCompatActivity, private val onFound: () -> Unit = {}) {
    var found: Release? = null
        internal set
    private var checking: Job? = null

    private val permission = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (activity.packageManager.canRequestPackageInstalls()) found?.let(::download)
        onFound()
    }

    /** One switch in Android's settings; after it updates come by themselves. */
    fun allow() = permission.launch(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${activity.packageName}".toUri()))

    /** Silent unless there is something to install. */
    fun checkDaily() {
        if (checking?.isActive != true && System.currentTimeMillis() - Settings.lastUpdateCheck > DAY) check()
    }

    fun check(done: (worked: Boolean) -> Unit = {}) {
        checking = activity.lifecycleScope.launch {
            val manifest = runCatching { HostClient.manifest() }.getOrNull()
            if (manifest == null || !Updates.isSigned(manifest)) return@launch done(false)
            Settings.lastUpdateCheck = System.currentTimeMillis()
            found = Updates.newer(manifest, BuildConfig.VERSION_NAME, activity.getString(R.string.language_code))
            onFound()
            done(true)
        }
    }

    /** What is new, and the one button. */
    fun offer() {
        val release = found ?: return
        val sheet = Sheet(activity, activity.getString(R.string.update_title, release.version))
        if (release.notes.isNotEmpty()) sheet.note(release.notes)
        val allowed = activity.packageManager.canRequestPackageInstalls()
        if (!allowed) sheet.note(activity.getString(R.string.install_permission))
        sheet.note(activity.getString(R.string.play_protect))
        sheet.button(if (allowed) R.string.update_now else R.string.allow_and_update) {
            sheet.dismiss()
            if (allowed) download(release)
            else allow()
        }
        sheet.show()
    }

    private fun download(release: Release) {
        val sheet = Sheet(activity, activity.getString(R.string.update))
        val progress = sheet.add(LinearProgressIndicator(activity).apply { isIndeterminate = true }, side = 16, top = 8)
        val message = sheet.note(activity.getString(R.string.update_downloading))
        lateinit var button: MaterialButton
        val job = activity.lifecycleScope.launch {
            try {
                val apk = UpdateInstall.fetch(activity, release) { activity.runOnUiThread { progress.setProgressCompat(it, true) } }
                progress.isIndeterminate = true
                message.setText(R.string.update_installing)
                // Android silently ignores its question from the background, so it waits for the person to come back.
                activity.withResumed { UpdateResult.onFailure = ::failed }
                UpdateInstall.install(activity, apk, quiet = false)
                sheet.dismiss()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                progress.isVisible = false
                message.setText(if (error is UpdateInstall.Refused) R.string.update_refused else R.string.update_failed)
                button.setText(R.string.close)
                Buzz.FAILED.on(message)
            }
        }
        button = sheet.button(R.string.cancel, quiet = true) { sheet.dismiss() }
        sheet.onClosed = { job.cancel() }
        sheet.show()
    }

    private fun failed(status: Int) {
        val blocked = status == PackageInstaller.STATUS_FAILURE_BLOCKED
        if (status == PackageInstaller.STATUS_FAILURE_ABORTED) return // the person said no
        Snackbar.make(activity.window.decorView.findViewById(android.R.id.content), if (blocked) R.string.update_blocked else R.string.update_not_installed, Snackbar.LENGTH_LONG).show()
    }

    companion object {
        private const val DAY = 24 * 60 * 60 * 1000L
    }
}
