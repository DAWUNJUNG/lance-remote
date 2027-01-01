package com.dawunjung.tailremote.android

import android.content.ClipboardManager
import android.os.Build
import android.os.LocaleList
import android.view.View
import android.view.ViewGroup
import android.view.inputmethod.EditorInfo
import android.widget.EditText
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.isVisible
import androidx.lifecycle.lifecycleScope
import com.dawunjung.tailremote.android.databinding.RowComputerBinding
import com.dawunjung.tailremote.android.databinding.RowNoticeBinding
import com.dawunjung.tailremote.android.databinding.RowSettingBinding
import com.dawunjung.tailremote.android.databinding.RowWelcomeBinding
import com.dawunjung.tailremote.android.databinding.SheetAddBinding
import com.google.android.material.chip.Chip
import com.google.android.material.snackbar.Snackbar
import com.journeyapps.barcodescanner.ScanContract
import com.journeyapps.barcodescanner.ScanOptions
import java.util.Locale
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** The first screen: saved computers, others their tailnet knows, and what to do when Tailscale is off. */
class ComputerList(private val activity: MainActivity, var list: ViewGroup, private val updater: () -> Updater) {
    private sealed interface Answer {
        data object Checking : Answer
        data object None : Answer
        data class Ready(val info: HostInfo) : Answer
    }

    private val answers = HashMap<HostAddress, Answer>()
    private var peers = emptyList<HostInfo.Peer>()
    private var job: Job? = null
    private var adding: Sheet? = null
    private val networks = Networks(activity) {
        ConnectionLog.add(R.string.log_network)
        refresh()
        activity.sessions.forEach { it.nudge("network") }
    }

    val thumbnails = Thumbnails(activity)

    /** How many screens are open; shown as a way back to them. */
    var openCount = 0
        set(value) {
            field = value
            render()
        }

    private val scanner = activity.registerForActivityResult(ScanContract()) { result ->
        result.contents?.let(::showAdd)
    }

    fun start() {
        networks.start()
        refresh()
    }

    fun stop() {
        networks.stop()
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
        if (info?.platform != null && info.platform != host.platform) Settings.updateHost(host.address) { it.copy(platform = info.platform) }
        render()
        if (info == null) return
        // A phone that can be controlled answers by itself, with the name its owner gave it.
        val found = coroutineScope {
            HostClient.peers(host.address).map { peer ->
                async {
                    when {
                        !peer.address.isPhone || !peer.online -> peer
                        Tailscale.isThisPhone(peer.address.host) -> null
                        else -> HostClient.status(peer.address)?.let { peer.copy(name = it.name ?: peer.name, available = true) } ?: peer
                    }
                }
            }.awaitAll().filterNotNull()
        }
        if (found.isNotEmpty()) {
            peers = (peers + found).associateBy { it.address }.values.toList()
            render()
        }
    }

    fun render() {
        list.removeAllViews()
        val hosts = Settings.hosts
        // At the first start the way to the first computer comes before an update.
        if (hosts.isNotEmpty()) update()
        if (openCount > 0) notice(activity.resources.getQuantityString(R.plurals.open_sessions, openCount, openCount), null, R.string.go_back_to_sessions, false) { activity.showSessions() }
        val together = if (openCount == 0) activity.known(Settings.layout) else emptyList()
        if (together.size > 1) notice(activity.getString(R.string.together), together.map { it.first.name }.distinct().joinToString(" · "), R.string.open_again, false) { activity.restore(Settings.layout) }
        when (Tailscale.state(activity)) {
            Tailscale.State.ON -> Unit
            Tailscale.State.OFF -> notice(R.string.tailscale_off, R.string.tailscale_off_body, R.string.open_tailscale)
            Tailscale.State.MISSING -> notice(R.string.tailscale_missing, R.string.tailscale_missing_body, R.string.get_tailscale)
        }
        activity.renderAdd()
        if (hosts.isEmpty()) { welcome(); update() }
        hosts.forEach { row(it, hosts.size) }
        allowUpdates() // below: nothing waits for it
        val (found, others) = peers.filter { peer -> hosts.none { it.address == peer.address } }.partition { it.available }
        if (found.isNotEmpty()) {
            heading(R.string.found_title)
            found.forEach(::peerRow)
        }
        if (others.isNotEmpty()) {
            heading(R.string.others_title)
            others.sortedByDescending { it.online }.forEach(::otherRow)
        }
    }

    private fun update() = updater().found?.let { notice(activity.getString(R.string.update_title, it.version), null, R.string.update_see, false) { updater().offer() } }

    /** Android asks for this once; without it every update needs the person. */
    private fun allowUpdates() {
        if (!Settings.autoUpdate || Settings.autoUpdateAsked || Settings.hosts.isEmpty() || Build.VERSION.SDK_INT < 31 || UpdateInstall.canBeQuiet(activity)) return
        val row = notice(activity.getString(R.string.auto_update_allow), activity.getString(R.string.auto_update_allow_body), R.string.auto_update_allow_button, false) { updater().allow() }
        row.second.isVisible = true
        row.second.setOnClickListener { Settings.autoUpdateAsked = true; render() }
    }

    /** Nothing here yet: two ways to add the first computer, and the way there. */
    private fun welcome() {
        val row = RowWelcomeBinding.inflate(activity.layoutInflater, list, true)
        // On a small phone the room goes to the two buttons.
        row.picture.isVisible = activity.resources.configuration.screenHeightDp >= 700
        row.scan.setOnClickListener { scan() }
        row.type.setOnClickListener { showAdd() }
    }

    private fun scan() = scanner.launch(ScanOptions().setDesiredBarcodeFormats(ScanOptions.QR_CODE).setBeepEnabled(false).setOrientationLocked(false)
        .setPrompt(activity.getString(R.string.scan_prompt)))

    private fun notice(title: Int, body: Int, action: Int) =
        notice(activity.getString(title), activity.getString(body), action, true) { Tailscale.open(activity) }

    private fun notice(title: String, body: String?, action: Int, warning: Boolean, run: () -> Unit): RowNoticeBinding {
        val row = RowNoticeBinding.inflate(activity.layoutInflater, list, true)
        row.root.setCardBackgroundColor(activity.getColor(if (warning) R.color.notice_container else R.color.primary_container))
        for (view in listOf(row.title, row.body)) view.setTextColor(activity.getColor(if (warning) R.color.on_notice_container else R.color.on_primary_container))
        row.title.text = title
        row.body.text = body
        row.body.isVisible = body != null
        row.action.setText(action)
        row.action.setOnClickListener { run() }
        return row
    }

    private fun heading(content: Int) = list.addView(TextView(activity).apply {
        setText(content)
        setTextAppearance(com.google.android.material.R.style.TextAppearance_Material3_TitleSmall)
        setTextColor(activity.getColor(R.color.on_surface_variant))
        setPadding(dp(4), dp(12), dp(4), dp(8))
        ViewCompat.setAccessibilityHeading(this, true)
    })

    private fun row(host: SavedHost, count: Int) {
        val row = RowComputerBinding.inflate(activity.layoutInflater, list, true)
        val answer = answers[host.address]
        val displays = (answer as? Answer.Ready)?.info?.displays.orEmpty()
        row.name.text = host.name
        val state = activity.getString(when (answer) {
            is Answer.Ready -> R.string.state_ready
            Answer.None -> R.string.state_offline
            else -> R.string.state_checking
        })
        val waiting = answer !is Answer.Ready && answer != Answer.None
        row.subtitle.isVisible = !waiting
        row.waiting.isVisible = waiting
        row.root.contentDescription = if (waiting) "${host.name}, $state" else null
        row.subtitle.text = platformName(host.platform)?.let { activity.getString(R.string.row_subtitle, it, state) } ?: state
        if (answer is Answer.Ready) row.subtitle.setTextColor(activity.getColor(R.color.ready))
        if (Settings.thumbnails) thumbnails.load(host.address)?.let {
            // A few computers are told apart by their screens; many have to fit.
            val picture = if (count <= 3 && activity.resources.configuration.screenHeightDp >= 600) row.picture else row.small
            picture.setImageBitmap(it)
            picture.isVisible = true
            picture.alpha = if (answer == Answer.None) 0.45f else 1f
            row.icon.isVisible = false
        }
        if (host.platform == "android") row.icon.setImageResource(R.drawable.ic_phone)
        row.root.setOnClickListener { openLast(host, displays) }
        if (displays.size > 1) {
            row.monitors.isVisible = true
            displays.forEachIndexed { index, display -> row.monitors.addView(chip(host, activity.getString(R.string.monitor_number, index + 1)) { activity.open(host, display.id) }) }
            row.monitors.addView(chip(host, activity.getString(R.string.monitor_all)) { activity.openAllPlaced(host, displays) })
        }
        row.menu.setOnClickListener {
            val sheet = Sheet(activity, host.name)
            sheet.row(activity.getString(R.string.rename), icon = R.drawable.ic_edit) { rename(host) }
            if (ScreensWidget.canPlace(activity)) sheet.row(activity.getString(R.string.widget_make), icon = R.drawable.ic_widget) { WidgetActivity.start(activity, host) }
            if (answer == Answer.None) sheet.row(activity.getString(R.string.help), icon = R.drawable.ic_help) { activity.showHelp() }
            sheet.row(activity.getString(R.string.remove), icon = R.drawable.ic_delete) { remove(host) }
            sheet.show()
        }
    }

    private fun chip(host: SavedHost, label: String, action: () -> Unit) = Chip(activity).apply {
        text = label
        contentDescription = "${host.name}, $label"
        setEnsureMinTouchTargetSize(true)
        chipStrokeWidth = 0f
        setChipBackgroundColorResource(R.color.primary_container)
        setTextColor(activity.getColor(R.color.on_primary_container))
        setOnClickListener { action() }
    }

    /** Straight back to where this computer was left: the open screen, or the monitor looked at last. */
    private fun openLast(host: SavedHost, displays: List<DisplayInfo>) {
        val open = activity.sessions.any { it.address == host.address }
        val last = host.display?.takeIf { id -> displays.isEmpty() || displays.any { it.id == id } }
        activity.open(host, if (open) null else last ?: (displays.firstOrNull { it.primary } ?: displays.firstOrNull())?.id)
    }

    private fun peerRow(peer: HostInfo.Peer) {
        val row = RowComputerBinding.inflate(activity.layoutInflater, list, true)
        row.name.text = peer.name
        row.subtitle.text = listOfNotNull(platformName(peer.platform), activity.getString(R.string.state_ready)).joinToString(" · ")
        row.subtitle.setTextColor(activity.getColor(R.color.ready))
        if (peer.address.isPhone) row.icon.setImageResource(R.drawable.ic_phone)
        row.menu.isVisible = false
        row.action.isVisible = true
        row.action.setText(R.string.add)
        val add = View.OnClickListener {
            val host = SavedHost(peer.address, peer.name, peer.platform)
            save(host)
            if (peer.address.isPhone) openLast(host, emptyList()) // where it can be asked to let this one in
        }
        row.action.setOnClickListener(add)
        row.root.setOnClickListener(add)
    }

    /** In the network but not to be reached: what it is, and what would change that. */
    private fun otherRow(peer: HostInfo.Peer) {
        val (state, help) = when {
            !peer.online -> R.string.peer_off to R.string.peer_off_help
            peer.address.isPhone -> R.string.peer_phone_closed to R.string.peer_phone_help
            else -> R.string.peer_no_app to R.string.peer_no_app_help
        }
        val row = RowSettingBinding.inflate(activity.layoutInflater, list, true)
        row.icon.isVisible = true
        row.icon.setImageResource(if (peer.address.isPhone) R.drawable.ic_phone else R.drawable.ic_computer)
        row.title.text = peer.name
        row.body.setText(state)
        row.root.setOnClickListener {
            val sheet = Sheet(activity, peer.name)
            sheet.note(activity.getString(help))
            if (help == R.string.peer_no_app_help) sheet.button(R.string.send_link) { sheet.dismiss(); Help.shareInstallLink(activity) }
            sheet.button(R.string.close, quiet = true) { sheet.dismiss() }
            sheet.show()
        }
    }

    private fun save(host: SavedHost) {
        if (Settings.hosts.none { it.address == host.address }) Settings.hosts = Settings.hosts + host
        refresh()
    }

    private fun remove(host: SavedHost) {
        val before = Settings.hosts
        Settings.hosts = before - host
        thumbnails.remove(host.address)
        render()
        Snackbar.make(activity.findViewById(R.id.root), activity.getString(R.string.removed, host.name), Snackbar.LENGTH_LONG)
            .setAction(R.string.undo) { Settings.hosts = before; render() }.show()
    }

    private fun rename(host: SavedHost) {
        val sheet = Sheet(activity, activity.getString(R.string.rename))
        val field = sheet.add(EditText(activity).apply {
            setText(host.name)
            setSelection(text.length)
            isSingleLine = true
            imeOptions = EditorInfo.IME_ACTION_DONE
            contentDescription = activity.getString(R.string.rename)
        }, side = 16)
        val save = {
            HostInfo.cleanName(field.text.toString())?.let { name -> Settings.updateHost(host.address) { it.copy(name = name) } }
            sheet.dismiss()
            render()
        }
        field.setOnEditorActionListener { _, action, _ -> (action == EditorInfo.IME_ACTION_DONE).also { if (it) save() } }
        sheet.button(R.string.save) { save() }
        sheet.show()
        field.requestFocus()
    }

    /** Type, paste or scan an address; [scanned] is checked right away. */
    fun showAdd(scanned: String? = null) {
        adding?.dismiss()
        val sheet = Sheet(activity, activity.getString(R.string.add_computer))
        val views = SheetAddBinding.inflate(activity.layoutInflater, sheet.content, true)
        adding = sheet
        sheet.onClosed = { if (adding === sheet) adding = null }
        fun refuse(problem: Int) {
            views.field.error = activity.getString(problem)
            Buzz.FAILED.on(views.root)
        }
        val submit = submit@{
            val tailnet = Tailscale.tailnet(activity) ?: Settings.hosts.firstNotNullOfOrNull { it.address.tailnet }
            val link = views.address.text.toString()
            val address = when (val parsed = HostAddress.parse(link, tailnet)) {
                is HostAddress.Parsed.Ok -> parsed.address
                is HostAddress.Parsed.Failed -> return@submit refuse(when (parsed.problem) {
                    HostAddress.Problem.EMPTY -> R.string.error_empty
                    HostAddress.Problem.IP_ADDRESS -> R.string.error_ip
                    HostAddress.Problem.INVALID -> R.string.error_invalid
                })
            }
            views.next.isEnabled = false
            views.next.setText(R.string.state_checking)
            activity.lifecycleScope.launch {
                val info = HostClient.status(address)
                if (!sheet.isShowing) return@launch
                views.next.isEnabled = true
                views.next.setText(R.string.next)
                if (info != null) {
                    sheet.dismiss()
                    return@launch confirm(address, info, link)
                }
                refuse(if ('.' in address.host) R.string.error_unreachable else R.string.error_short_name)
                views.anyway.isVisible = true
                views.help.isVisible = true
                views.anyway.setOnClickListener {
                    sheet.dismiss()
                    save(SavedHost(address, address.host.substringBefore('.'), null))
                }
            }
        }
        views.address.imeHintLocales = LocaleList(Locale.ENGLISH) // addresses have no Korean letters
        views.address.addTextChangedListener(object : android.text.TextWatcher {
            override fun afterTextChanged(text: android.text.Editable?) {
                views.field.error = null
                views.anyway.isVisible = false
            }
            override fun beforeTextChanged(text: CharSequence?, start: Int, count: Int, after: Int) = Unit
            override fun onTextChanged(text: CharSequence?, start: Int, before: Int, count: Int) = Unit
        })
        views.scan.setOnClickListener { scan() }
        views.paste.setOnClickListener {
            val clip = activity.getSystemService(ClipboardManager::class.java).primaryClip
            clip?.takeIf { it.itemCount > 0 }?.getItemAt(0)?.coerceToText(activity)?.let { views.address.setText(it.trim().take(400)) }
        }
        views.help.setOnClickListener { sheet.dismiss(); activity.showHelp() }
        views.next.setOnClickListener { submit() }
        views.address.setOnEditorActionListener { _, action, _ -> (action == EditorInfo.IME_ACTION_DONE).also { if (it) submit() } }
        sheet.show()
        if (scanned != null) {
            views.address.setText(scanned.trim().take(400))
            submit()
        } else {
            views.address.requestFocus()
            views.address.postDelayed({ WindowCompat.getInsetsController(sheet.window!!, views.address).show(WindowInsetsCompat.Type.ime()) }, 200)
        }
    }

    /** A QR code can come from anyone, so the person sees which computer it is before anything opens. */
    private fun confirm(address: HostAddress, info: HostInfo, link: String) {
        val host = SavedHost(address, info.name ?: address.host.substringBefore('.'), info.platform)
        val sheet = Sheet(activity, activity.getString(R.string.confirm_title))
        sheet.note(listOfNotNull(host.name, platformName(host.platform)).joinToString(" · ") + "\n" + address.label)
        sheet.note(activity.getString(R.string.confirm_body))
        sheet.button(R.string.connect) {
            Buzz.DONE.on(it)
            sheet.dismiss()
            HostClient.signIn(address, link)
            save(host)
            openLast(Settings.hosts.first { saved -> saved.address == address }, info.displays)
        }
        sheet.button(R.string.cancel, quiet = true) { sheet.dismiss() }
        sheet.show()
    }

    companion object {
        fun platformName(platform: String?) = when (platform) {
            "macos" -> "Mac"
            "windows" -> "Windows"
            "linux" -> "Linux"
            "android" -> "Android"
            else -> null
        }
    }
}
