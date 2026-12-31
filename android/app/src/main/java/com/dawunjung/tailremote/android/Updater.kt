package com.dawunjung.tailremote.android

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.core.content.pm.PackageInfoCompat
import androidx.core.net.toUri
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.withResumed
import com.google.android.material.button.MaterialButton
import com.google.android.material.progressindicator.LinearProgressIndicator
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Finds, verifies and hands over a new version. It never comes up by itself: the list shows a card, and
 * Android asks once more before it installs. Create it with the activity, for the permission's answer.
 */
class Updater(private val activity: AppCompatActivity, private val onFound: () -> Unit = {}) {
    var found: Release? = null
        internal set
    private var checking: Job? = null

    /** The download is not the update it claimed to be. */
    private class Refused : IOException()

    private val permission = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (activity.packageManager.canRequestPackageInstalls()) found?.let(::download)
    }

    /** Silent unless there is something to install. */
    fun checkDaily() {
        if (checking?.isActive != true && System.currentTimeMillis() - Settings.lastUpdateCheck > DAY) check()
    }

    fun check(done: (worked: Boolean) -> Unit = {}) {
        checking = activity.lifecycleScope.launch {
            val manifest = runCatching { HostClient.manifest() }.getOrNull()
            if (manifest == null || !Updates.isSigned(manifest)) return@launch done(false)
            Settings.lastUpdateCheck = System.currentTimeMillis()
            found = Updates.newer(manifest, BuildConfig.VERSION_NAME, activity.resources.configuration.locales[0].language)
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
            else permission.launch(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, "package:${activity.packageName}".toUri()))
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
                val apk = fetch(release) { progress.setProgressCompat(it, true) }
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", apk)
                // Android silently ignores this from the background, so it waits for the person to come back.
                activity.withResumed {
                    activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
                }
                sheet.dismiss()
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                progress.isVisible = false
                message.setText(if (error is Refused) R.string.update_refused else R.string.update_failed)
                button.setText(R.string.close)
                Buzz.FAILED.on(message)
            }
        }
        button = sheet.button(R.string.cancel, quiet = true) { sheet.dismiss() }
        sheet.onClosed = { job.cancel() }
        sheet.show()
    }

    private suspend fun fetch(release: Release, progress: (Int) -> Unit): File = withContext(Dispatchers.IO) {
        val folder = File(activity.cacheDir, "updates").apply { deleteRecursively(); mkdirs() }
        val apk = File(folder, "LanceVersion-Android-${release.version}.apk")
        val connection = HostClient.open(release.url, 30_000, redirects = true)
        try {
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val size = connection.contentLengthLong
            var shown = 0
            connection.inputStream.use { input ->
                Updates.save(input, apk, release.sha256) { read ->
                    val percent = if (size > 0) (read * 100 / size).toInt() else 0
                    if (percent != shown) activity.runOnUiThread { progress(percent) }
                    shown = percent
                }
            }
        } finally {
            connection.disconnect()
        }
        if (!isUpdate(activity, apk)) {
            apk.delete()
            throw Refused()
        }
        apk
    }

    companion object {
        private const val DAY = 24 * 60 * 60 * 1000L

        /** This app, newer, and signed with the same certificate as the copy that is running. */
        fun isUpdate(context: Context, apk: File, installed: Long = PackageInfoCompat.getLongVersionCode(context.packageManager.getPackageInfo(context.packageName, 0))): Boolean {
            val packages = context.packageManager
            val offered = packages.getPackageArchiveInfo(apk.path, SIGNATURES) ?: return false
            val signers = signers(offered)
            return offered.packageName == context.packageName && PackageInfoCompat.getLongVersionCode(offered) > installed &&
                signers.isNotEmpty() && signers == signers(packages.getPackageInfo(context.packageName, SIGNATURES))
        }

        // Android 9 leaves signingInfo empty for a file that is not installed.
        @Suppress("DEPRECATION")
        private val SIGNATURES = if (Build.VERSION.SDK_INT >= 29) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

        @Suppress("DEPRECATION")
        private fun signers(info: PackageInfo): Set<Signature> =
            (if (Build.VERSION.SDK_INT >= 29) info.signingInfo?.apkContentsSigners else info.signatures).orEmpty().toSet()
    }
}
