package com.dawunjung.tailremote.android

import android.content.ClipboardManager
import android.net.ConnectivityManager
import android.net.LinkProperties
import android.net.Network
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.TextView
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.widget.PopupMenu
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import com.dawunjung.tailremote.android.databinding.DialogAddBinding
import com.dawunjung.tailremote.android.databinding.RowComputerBinding
import com.dawunjung.tailremote.android.databinding.RowNoticeBinding
import com.google.android.material.dialog.MaterialAlertDialogBuilder
import com.google.android.material.snackbar.Snackbar
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** The first screen: saved computers, others their tailnet knows, and what to do when Tailscale is off. */
class ComputerList(private val activity: MainActivity, private val list: ViewGroup, private val open: (SavedHost, String?) -> Unit) {
    private sealed interface Answer {
        data object Checking : Answer
        data object None : Answer
        data class Ready(val info: HostInfo) : Answer
    }

    private val answers = HashMap<HostAddress, Answer>()
    private var peers = emptyList<HostInfo.Peer>()
    private var job: Job? = null
    private var addField: EditText? = null

    /** How many screens are open; shown as a way back to them. */
    var openCount = 0
        set(value) {
            field = value
            render()
        }

    private val scanner = activity.registerForActivityResult(ScanContract()) { result ->
        result.contents?.let { addField?.setText(it) }
    }

    private val network = object : ConnectivityManager.NetworkCallback() {
        override fun onLinkPropertiesChanged(network: Network, properties: LinkProperties) = changed()
        override fun onLost(network: Network) = changed()
        private fun changed() = activity.runOnUiThread {
            refresh()
            activity.sessions.forEach { it.nudge("network") }
        }
    }

    fun start() {
        // The default network, which is Tailscale's VPN whenever that is on.
        activity.getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(network)
        refresh()
    }

    fun stop() {
        activity.getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(network)
        job?.cancel()
    }

    fun refresh() {
        job?.cancel()
        val hosts = Settings.hosts
        for (host in hosts) if (answers[host.address] !is Answer.Ready) answers[host.address] = Answer.Checking
        render()
        job = activity.lifecycleScope.launch {
            for (host in hosts) launch { check(host) }
        }
    }

    private suspend fun check(host: SavedHost) {
        val info = HostClient.status(host.address)
        answers[host.address] = if (info == null) Answer.None else Answer.Ready(info)
        if (info?.platform != null && info.platform != host.platform) update(host.address) { it.copy(platform = info.platform) }
        render()
        if (info == null) return
        val found = HostClient.peers(host.address)
        if (found.isNotEmpty()) {
            peers = (peers + found).associateBy { it.address }.values.toList()
            render()
        }
    }

    private fun update(address: HostAddress, change: (SavedHost) -> SavedHost) {
        Settings.hosts = Settings.hosts.map { if (it.address == address) change(it) else it }
    }

    private fun render() {
        list.removeAllViews()
        if (openCount > 0) notice(activity.resources.getQuantityString(R.plurals.open_sessions, openCount, openCount), null, R.string.go_back_to_sessions, false) { activity.showSessions() }
        when (Tailscale.state(activity)) {
            Tailscale.State.ON -> Unit
            Tailscale.State.OFF -> notice(R.string.tailscale_off, R.string.tailscale_off_body, R.string.open_tailscale)
            Tailscale.State.MISSING -> notice(R.string.tailscale_missing, R.string.tailscale_missing_body, R.string.get_tailscale)
        }
        val hosts = Settings.hosts
        if (hosts.isEmpty()) {
            text(R.string.empty_title, com.google.android.material.R.style.TextAppearance_Material3_TitleLarge, R.color.on_surface, 24)
            text(R.string.empty_body, com.google.android.material.R.style.TextAppearance_Material3_BodyLarge, R.color.on_surface_variant, 8)
        }
        hosts.forEach(::row)
        val found = peers.filter { peer -> hosts.none { it.address == peer.address } }
        if (found.isNotEmpty()) {
            text(R.string.found_title, com.google.android.material.R.style.TextAppearance_Material3_TitleSmall, R.color.on_surface_variant, 16)
            found.forEach(::peerRow)
        }
    }

    private fun notice(title: Int, body: Int, action: Int) =
        notice(activity.getString(title), activity.getString(body), action, true) { Tailscale.open(activity) }

    private fun notice(title: String, body: String?, action: Int, warning: Boolean, run: () -> Unit) {
        val row = RowNoticeBinding.inflate(activity.layoutInflater, list, true)
        row.root.setCardBackgroundColor(activity.getColor(if (warning) R.color.notice_container else R.color.primary_container))
        for (view in listOf(row.title, row.body)) view.setTextColor(activity.getColor(if (warning) R.color.on_notice_container else R.color.on_primary_container))
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body != null
        row.action.setText(action)
        row.action.setOnClickListener { run() }
    }

    private fun text(content: Int, style: Int, color: Int, top: Int) = list.addView(TextView(activity).apply {
        setText(content)
        setTextAppearance(style)
        setTextColor(activity.getColor(color))
        setPadding(dp(4), dp(top), dp(4), dp(8))
    })

    private fun row(host: SavedHost) {
        val row = RowComputerBinding.inflate(activity.layoutInflater, list, true)
        val answer = answers[host.address]
        val displays = (answer as? Answer.Ready)?.info?.displays.orEmpty()
        row.name.text = host.name
        val state = activity.getString(when (answer) {
            is Answer.Ready -> R.string.state_ready
            Answer.None -> R.string.state_offline
            else -> R.string.state_checking
        })
        row.subtitle.text = platformName(host.platform)?.let { activity.getString(R.string.row_subtitle, it, state) } ?: state
        if (answer is Answer.Ready) row.subtitle.setTextColor(activity.getColor(R.color.ready))
        row.root.setOnClickListener { open(host, (displays.firstOrNull { it.primary } ?: displays.firstOrNull())?.id) }
        if (displays.size > 1) {
            row.action.isVisible = true
            row.action.text = activity.resources.getQuantityString(R.plurals.monitors, displays.size, displays.size)
            row.action.setOnClickListener { pickDisplay(it, host, displays) }
        }
        row.menu.setOnClickListener { anchor ->
            PopupMenu(activity, anchor).apply {
                menu.add(R.string.rename).setOnMenuItemClickListener { rename(host); true }
                menu.add(R.string.remove).setOnMenuItemClickListener { remove(host); true }
            }.show()
        }
    }

    private fun peerRow(peer: HostInfo.Peer) {
        val row = RowComputerBinding.inflate(activity.layoutInflater, list, true)
        row.name.text = peer.name
        row.subtitle.text = listOfNotNull(platformName(peer.platform), peer.address.host).joinToString(" · ")
        row.menu.isVisible = false
        row.action.isVisible = true
        row.action.setText(R.string.add)
        val add = View.OnClickListener { save(SavedHost(peer.address, peer.name, peer.platform)) }
        row.action.setOnClickListener(add)
        row.root.setOnClickListener(add)
    }

    /** Every monitor on its own, or all of them side by side. */
    private fun pickDisplay(anchor: View, host: SavedHost, displays: List<DisplayInfo>) {
        PopupMenu(activity, anchor).apply {
            menu.add(R.string.open_all_monitors).setOnMenuItemClickListener { activity.openAll(host, displays); true }
            displays.forEachIndexed { index, display ->
                val name = activity.getString(R.string.monitor_number, index + 1)
                menu.add(if (display.name.isEmpty()) name else "$name · ${display.name}").setOnMenuItemClickListener { open(host, display.id); true }
            }
        }.show()
    }

    private fun save(host: SavedHost) {
        if (Settings.hosts.none { it.address == host.address }) Settings.hosts = Settings.hosts + host
        refresh()
    }

    private fun remove(host: SavedHost) {
        val before = Settings.hosts
        Settings.hosts = before - host
        render()
        Snackbar.make(activity.findViewById(R.id.root), activity.getString(R.string.removed, host.name), Snackbar.LENGTH_LONG)
            .setAction(R.string.undo) { Settings.hosts = before; render() }.show()
    }

    private fun rename(host: SavedHost) {
        val field = EditText(activity).apply { setText(host.name); setSelection(text.length); isSingleLine = true }
        val frame = FrameLayout(activity).apply { setPadding(dp(20), dp(8), dp(20), 0); addView(field) }
        MaterialAlertDialogBuilder(activity).setTitle(R.string.rename).setView(frame)
            .setNegativeButton(R.string.cancel, null)
            .setPositiveButton(R.string.save) { _, _ ->
                HostInfo.cleanName(field.text.toString())?.let { name -> update(host.address) { it.copy(name = name) } }
                render()
            }.show()
    }

    fun showAdd() {
        val views = DialogAddBinding.inflate(activity.layoutInflater)
        val dialog = MaterialAlertDialogBuilder(activity).setTitle(R.string.add_computer).setView(views.root)
            .setNegativeButton(R.string.cancel, null).setPositiveButton(R.string.add, null).show()
        val confirm = dialog.getButton(AlertDialog.BUTTON_POSITIVE)
        var failed: HostAddress? = null
        addField = views.address
        dialog.setOnDismissListener { addField = null }
        views.address.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(text: android.text.Editable?) {
                views.field.error = null
                failed = null
                confirm.setText(R.string.add)
            }
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
        })
        views.scan.setOnClickListener {
            scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false).setOrientationLocked(false)
                .setPrompt(activity.getString(R.string.scan_prompt)))
        }
        views.paste.setOnClickListener {
            val clip = activity.getSystemService(ClipboardManager::class.java).primaryClip
            clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(activity)?.let { views.address.setText(it.trim().take(400)) }
        }
        val submit = submit@{
            val tailnet = Settings.hosts.firstNotNullOfOrNull { it.address.tailnet }
            val parsed = HostAddress.parse(views.address.text.toString(), tailnet)
            if (parsed is HostAddress.Parsed.Failed) {
                views.field.error = activity.getString(when (parsed.problem) {
                    HostAddress.Problem.EMPTY -> R.string.error_empty
                    HostAddress.Problem.NOT_HTTPS -> R.string.error_not_https
                    HostAddress.Problem.IP_ADDRESS -> R.string.error_ip
                    HostAddress.Problem.INVALID -> R.string.error_invalid
                })
                return@submit
            }
            val address = (parsed as HostAddress.Parsed.Ok).address
            fun finish(info: HostInfo?) {
                save(SavedHost(address, info?.name ?: address.host.substringBefore('.'), info?.platform))
                dialog.dismiss()
            }
            if (failed == address) return@submit finish(null)
            confirm.isEnabled = false
            confirm.setText(R.string.state_checking)
            activity.lifecycleScope.launch {
                val info = HostClient.status(address)
                if (!dialog.isShowing) return@launch
                confirm.isEnabled = true
                if (info != null) return@launch finish(info)
                confirm.setText(R.string.add_anyway)
                views.field.error = activity.getString(if ('.' in address.host) R.string.error_unreachable else R.string.error_short_name)
                failed = address
            }
        }
        confirm.setOnClickListener { submit() }
        views.address.setOnEditorActionListener { _, action, _ -> (action == EditorInfo.IME_ACTION_DONE).also { if (it) submit() } }
    }

    companion object {
        fun platformName(platform: String?) = when (platform) {
            "macos" -> "Mac"
            "windows" -> "Windows"
            "linux" -> "Linux"
            else -> null
        }
    }
}
