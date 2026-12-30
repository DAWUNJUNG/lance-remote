package com.dawunjung.tailremote.android

import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.net.Uri
import android.os.Build
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.progressindicator.LinearProgressIndicator
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Finds, verifies and hands over a new version. Android itself asks before installing. */
class Updater(private val activity: AppCompatActivity) {
    private val daily = 24 * 60 * 60 * 1000L

    /** At most once a day, and silent unless there is something to install. */
    fun checkQuietly() {
        if (System.currentTimeMillis() - Settings.lastUpdateCheck < daily) return
        check { _, _ -> }
    }

    /** [done] hears whether the check worked and whether a new version was offered. */
    fun check(done: (worked: Boolean, offered: Boolean) -> Unit) {
        activity.lifecycleScope.launch {
            val manifest = runCatching { HostClient.manifest() }.getOrNull()
            if (manifest == null || !Updates.isSigned(manifest)) return@launch done(false, false)
            Settings.lastUpdateCheck = System.currentTimeMillis()
            val release = Updates.newer(manifest, BuildConfig.VERSION_NAME)
            if (release != null) offer(release)
            done(true, release != null)
        }
    }

    private fun offer(release: Release) {
        MaterialAlertDialogBuilder(activity)
            .setTitle(activity.getString(R.string.update_title, release.version))
            .setMessage(R.string.update_body)
            .setNegativeButton(R.string.later, null)
            .setPositiveButton(R.string.update_now) { _, _ -> start(release) }
            .show()
    }

    private fun start(release: Release) {
        if (!activity.packageManager.canRequestPackageInstalls()) {
            android.widget.Toast.makeText(activity, R.string.install_permission, android.widget.Toast.LENGTH_LONG).show()
            activity.startActivity(Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
            // Ask again on return instead of tomorrow.
            Settings.lastUpdateCheck = 0
            return
        }
        val progress = LinearProgressIndicator(activity).apply { isIndeterminate = true; setPadding(dp(24), dp(16), dp(24), dp(8)) }
        lateinit var job: kotlinx.coroutines.Job
        val dialog = MaterialAlertDialogBuilder(activity).setTitle(R.string.update_downloading).setView(progress)
            .setCancelable(false).setNegativeButton(R.string.cancel) { _, _ -> job.cancel() }.show()
        job = activity.lifecycleScope.launch {
            try {
                val apk = download(release)
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.files", apk)
                activity.startActivity(Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION))
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                MaterialAlertDialogBuilder(activity).setMessage(R.string.update_failed).setPositiveButton(android.R.string.ok, null).show()
            } finally {
                dialog.dismiss()
            }
        }
    }

    private suspend fun download(release: Release): File = withContext(Dispatchers.IO) {
        val folder = File(activity.cacheDir, "updates").apply { deleteRecursively(); mkdirs() }
        val apk = File(folder, "TailRemote-Viewer-${release.version}.apk")
        val connection = HostClient.open(release.url, 30_000, redirects = true)
        try {
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            connection.inputStream.use { Updates.save(it, apk, release.sha256) }
        } finally {
            connection.disconnect()
        }
        if (!isSameApp(activity, apk)) {
            apk.delete()
            throw IOException("update is not signed like this app")
        }
        apk
    }

    companion object {
        /** This app, signed with the same certificate as the copy that is running. */
        fun isSameApp(context: Context, apk: File): Boolean {
            val packages = context.packageManager
            val offered = packages.getPackageArchiveInfo(apk.path, SIGNATURES) ?: return false
            val signers = signers(offered)
            return offered.packageName == context.packageName && signers.isNotEmpty() &&
                signers == signers(packages.getPackageInfo(context.packageName, SIGNATURES))
        }

        // Android 9 leaves signingInfo empty for a file that is not installed.
        @Suppress("DEPRECATION")
        private val SIGNATURES = if (Build.VERSION.SDK_INT >= 29) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

        @Suppress("DEPRECATION")
        private fun signers(info: PackageInfo): Set<Signature> =
            (if (Build.VERSION.SDK_INT >= 29) info.signingInfo?.apkContentsSigners else info.signatures).orEmpty().toSet()
    }
}
