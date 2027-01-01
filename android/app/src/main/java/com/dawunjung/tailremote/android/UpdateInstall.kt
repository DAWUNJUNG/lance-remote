package com.dawunjung.tailremote.android

import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.BroadcastReceiver
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.os.Build
import androidx.core.content.IntentCompat
import androidx.core.content.pm.PackageInfoCompat
import java.io.File
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Downloads a release, makes sure it is this app's own, and hands it to Android. */
object UpdateInstall {
    /** The download is not the update it claimed to be. */
    class Refused : IOException()

    suspend fun fetch(context: Context, release: Release, progress: (Int) -> Unit = {}): File = withContext(Dispatchers.IO) {
        val folder = File(context.cacheDir, "updates").apply { deleteRecursively(); mkdirs() }
        val apk = File(folder, "LanceRemote-Android-${release.version}.apk")
        val connection = HostClient.open(release.url, 30_000, redirects = true)
        try {
            if (connection.responseCode != 200) throw IOException("HTTP ${connection.responseCode}")
            val size = connection.contentLengthLong
            var shown = 0
            connection.inputStream.use { input ->
                Updates.save(input, apk, release.sha256) { read ->
                    val percent = if (size > 0) (read * 100 / size).toInt() else 0
                    if (percent != shown) progress(percent)
                    shown = percent
                }
            }
        } finally {
            connection.disconnect()
        }
        if (!isUpdate(context, apk)) {
            apk.delete()
            throw Refused()
        }
        apk
    }

    /** Whether Android may let this app renew itself without asking: once it is allowed to install, from Android 12 on. */
    fun canBeQuiet(context: Context) = Build.VERSION.SDK_INT >= 31 && context.packageManager.canRequestPackageInstalls()

    /** [UpdateResult] hears how it went. [quiet]: nobody is there to answer a question, so none is asked. */
    suspend fun install(context: Context, apk: File, quiet: Boolean) = withContext(Dispatchers.IO) {
        val installer = context.packageManager.packageInstaller
        installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            setAppPackageName(context.packageName)
            setSize(apk.length())
            if (Build.VERSION.SDK_INT >= 31) setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
        }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                session.openWrite("app", 0, apk.length()).use { output ->
                    apk.inputStream().use { it.copyTo(output) }
                    session.fsync(output)
                }
                val result = Intent(context, UpdateResult::class.java).putExtra(UpdateResult.QUIET, quiet)
                val flags = PendingIntent.FLAG_UPDATE_CURRENT or if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0 // Android adds the answer
                session.commit(PendingIntent.getBroadcast(context, id, result, flags).intentSender)
            }
        } catch (error: Throwable) {
            runCatching { installer.abandonSession(id) }
            throw error
        }
    }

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

/** Android's answer to an installation. After a success this app is already the new one. */
class UpdateResult : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        if (status == PackageInstaller.STATUS_SUCCESS) return
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            if (!intent.getBooleanExtra(QUIET, false)) {
                val question = IntentCompat.getParcelableExtra(intent, Intent.EXTRA_INTENT, Intent::class.java) ?: return
                runCatching { context.startActivity(question.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            } else runCatching { context.packageManager.packageInstaller.abandonSession(intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)) }
            return // the list goes on showing the card
        }
        onFailure?.invoke(status)
    }

    companion object {
        const val QUIET = "quiet"
        var onFailure: ((status: Int) -> Unit)? = null
    }
}

/** Twice a day, and only while nobody uses the app or this phone through it: Android closes an app to renew it. */
class UpdateJob : JobService() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main)
    private var work: Job? = null

    override fun onStartJob(params: JobParameters): Boolean {
        if (!Settings.autoUpdate || !UpdateInstall.canBeQuiet(this)) return false
        work = scope.launch {
            val done = runCatching { renew() }.getOrDefault(true) // a failed download waits for the next time
            jobFinished(params, !done)
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        work?.cancel()
        return true
    }

    override fun onDestroy() {
        scope.cancel()
        super.onDestroy()
    }

    private suspend fun renew(): Boolean {
        val manifest = HostClient.manifest()
        if (!Updates.isSigned(manifest)) return true
        val release = Updates.newer(manifest, BuildConfig.VERSION_NAME) ?: return true
        if (App.inUse) return false
        val apk = UpdateInstall.fetch(this, release)
        if (App.inUse) return false
        UpdateInstall.install(this, apk, quiet = true)
        return true
    }

    companion object {
        private const val ID = 1
        private const val PERIOD = 12 * 60 * 60 * 1000L

        fun schedule(context: Context) {
            val scheduler = context.getSystemService(JobScheduler::class.java)
            if (!Settings.autoUpdate) return scheduler.cancel(ID)
            if (scheduler.getPendingJob(ID) != null) return
            scheduler.schedule(JobInfo.Builder(ID, ComponentName(context, UpdateJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setRequiresBatteryNotLow(true).setPeriodic(PERIOD).build())
        }
    }
}
