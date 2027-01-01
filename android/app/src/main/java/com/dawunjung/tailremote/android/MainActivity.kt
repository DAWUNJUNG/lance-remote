package com.dawunjung.tailremote.android

import android.Manifest
import android.app.ActivityManager
import android.appwidget.AppWidgetManager
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Intent
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.view.InputDevice
import android.view.KeyCharacterMap
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.ValueCallback
import android.widget.FrameLayout
import android.widget.ImageButton
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.graphics.Insets
import androidx.core.graphics.drawable.toDrawable
import androidx.core.net.toUri
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.core.view.isVisible
import androidx.core.view.updatePadding
import androidx.lifecycle.lifecycleScope
import com.dawunjung.tailremote.android.databinding.ActivityMainBinding
import com.google.android.material.button.MaterialButton
import com.google.android.material.snackbar.Snackbar
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * The computer list and the open screens. Both live in this one activity so that going back to the list,
 * rotating, folding or resizing never touches a running session.
 */
class MainActivity : AppCompatActivity(), SessionHost {
    private lateinit var binding: ActivityMainBinding
    /** The list's own views. Newer than [binding] once the theme, language or text size changed. */
    private lateinit var start: ActivityMainBinding
    internal lateinit var computers: ComputerList
    private lateinit var mouse: MouseCapture
    private lateinit var keySheet: KeySheet
    internal val updater = Updater(this) { computers.render() }
    private val systemKeys = SystemKeys(this)
    private val space = Workspace<Session>()
    private var running = false
    private var fullscreen = false
    private var recreateWhenIdle = false

    /** Off: the hardware keyboard works on the phone until Ctrl+Alt+Shift+F12 is pressed again. */
    private var keysToComputer = true
    private var lastInput = 0L
    private var fileCallback: ValueCallback<Array<Uri>>? = null

    val sessions: List<Session> get() = space.open
    val current: Session? get() = space.current

    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val many = data?.clipData?.let { clip -> List(clip.itemCount) { clip.getItemAt(it).uri } }
        fileCallback?.onReceiveValue((many ?: listOfNotNull(data?.data)).toTypedArray())
        fileCallback = null
    }
    private var sendTarget: Session? = null
    private val filesToSend = registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { files ->
        sendTarget?.let { if (files.isNotEmpty()) send(it.address, files) }
        sendTarget = null
    }
    private val notices = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}
    private val storage = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    private val back = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            when {
                keySheet.shown != null -> keySheet.shown?.dismiss()
                mouse.active -> mouse.stop()
                binding.sessionScreen.isVisible && fullscreen -> setFullscreen(false)
                // Leaves the screens open; only "close" closes them.
                binding.sessionScreen.isVisible -> showList()
                else -> moveTaskToBack(true)
            }
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        lastConfig = Configuration(resources.configuration)
        binding = ActivityMainBinding.inflate(layoutInflater)
        setContentView(binding.root)
        fillWindow()
        onBackPressedDispatcher.addCallback(this, back)
        start = binding
        computers = ComputerList(this, binding.list) { updater }
        mouse = MouseCapture(binding.panes, binding.pointer) { current?.webView }

        wireList()
        binding.listButton.setOnClickListener { showList() }
        binding.splitButton.setOnClickListener { showSplit() }
        binding.fullscreenButton.setOnClickListener { setFullscreen(true) }
        binding.revealButton.setOnClickListener { setFullscreen(false) }
        binding.moreButton.setOnClickListener { showMore() }
        binding.panes.onPaneTouched = { space.activate(it); renderSessions() }
        binding.panes.onShare = { path, share -> space.share(path, share); showPanes() }
        binding.panes.mayAdd = { what -> space.panes.any { it === what } || space.panes.size < maxPanes }
        binding.panes.onDropped = { what, pane, side -> sessions.firstOrNull { it === what }?.let { space.move(it, pane, side); renderSessions() } }
        binding.keyRow.onKeys = ::pressKeys
        binding.keyRow.onLatch = { code, lock -> current?.toggleModifier(code, lock) }
        binding.keyRow.onMarked = { renderKeyRow(binding.keyRow.typing) }
        binding.keyRow.onMore = { keySheet.show() }
        binding.keyRow.onHideKeyboard = { WindowCompat.getInsetsController(window, binding.root).hide(WindowInsetsCompat.Type.ime()) }
        binding.keyPad.onKey = binding.keyRow::press
        keySheet = KeySheet(this, binding.keyRow, ::renderPad)
        binding.root.onKey = ::onHardwareKey
        ViewCompat.setOnApplyWindowInsetsListener(binding.root) { _, insets -> applyInsets(insets) }

        KeepAliveService.onExpire = ::closeIdle
        savedInstanceState?.getStringArrayList(OPEN)?.let(::restore)
        updater.check()
        if (savedInstanceState == null && intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY == 0) openWidget(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        openWidget(intent)
    }

    private fun wireList() {
        start.toolbar.setOnMenuItemClickListener {
            when (it.itemId) {
                R.id.refresh -> computers.refresh()
                R.id.help -> showHelp()
                R.id.settings -> startActivity(Intent(this, SettingsActivity::class.java))
            }
            true
        }
        start.addButton.setOnClickListener { computers.showAdd() }
    }

    /** The list as it looks now, while the open screens go on. */
    private fun renewList() {
        theme.applyStyle(R.style.Theme_TailRemote, true)
        window.setBackgroundDrawable(getColor(R.color.surface).toDrawable())
        val old = start
        start = ActivityMainBinding.inflate(layoutInflater)
        listOf(old.listScreen to start.listScreen, old.addButton to start.addButton).forEachIndexed { index, (before, after) ->
            binding.root.removeView(before)
            start.root.removeView(after)
            binding.root.addView(after, index)
            after.isVisible = before.isVisible
        }
        wireList()
        computers.list = start.list
        computers.render()
        with(binding) {
            for ((button, name) in listOf(listButton to R.string.computers, splitButton to R.string.split, fullscreenButton to R.string.fullscreen, moreButton to R.string.more)) {
                button.contentDescription = getString(name)
                button.tooltipText = getString(name)
            }
        }
        ViewCompat.requestApplyInsets(binding.root)
    }

    override fun onDestroy() {
        sessions.forEach(Session::park)
        KeepAliveService.onExpire = null
        KeepAliveService.stop(this)
        super.onDestroy()
    }

    override fun onStart() {
        super.onStart()
        running = true
        KeepAliveService.stop(this)
        updater.checkDaily()
        computers.start()
        renderSessions()
        sessions.forEach { it.applySettings(); it.nudge("resume") }
        offerNotice()
    }

    /** Whoever comes back to an open screen now knows what the notice would have been for. */
    private fun offerNotice() {
        if (!wasAway || Build.VERSION.SDK_INT < 33 || Settings.noticeOffers >= 2 || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return
        wasAway = false
        Settings.noticeOffers++
        tell(getString(R.string.notice_offer), 10_000).setAction(R.string.notice_on) {
            Settings.noticeOffers = 2
            notices.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }

    private var wasAway = false

    /** Too long away: only screens in the middle of a file stay. */
    private fun closeIdle(done: (busy: Boolean) -> Unit) {
        val live = sessions.filter { !it.parked }
        var waiting = live.size
        var busy = false
        if (live.isEmpty()) done(false)
        for (session in live) session.transferring {
            if (it) busy = true else if (!running) session.park()
            if (--waiting == 0) done(busy)
        }
    }

    override fun onPause() {
        super.onPause()
        rememberScreens()
    }

    override fun onStop() {
        super.onStop()
        binding.keyRow.clear()
        running = false
        computers.stop()
        sessions.forEach(Session::releaseKeys)
        if (sessions.any { !it.parked } && !isFinishing) {
            KeepAliveService.start(this)
            wasAway = true
        }
        renderSessions()
    }

    // Android closes apps in the background to free memory; tabs come back and reconnect.
    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putStringArrayList(OPEN, ArrayList(layout()))
    }

    private fun layout() = listOf("${space.panes.size} ${sessions.indexOf(current)} ${Arrangement.write(space.plan())}") + sessions.map { "${it.address.origin}\n${it.displayId.orEmpty()}" }

    /** The computers of a [layout] with their monitors; null for one that is not in the list any more. */
    private fun screens(layout: List<String>) = layout.drop(1).filter { !it.startsWith(ScreensWidget.PLAN) }.map { entry ->
        val (origin, display) = entry.split('\n', limit = 2)
        Settings.hosts.firstOrNull { it.address.origin == origin }?.let { it to display.ifEmpty { null } }
    }

    fun known(layout: List<String>) = screens(layout).filterNotNull()

    fun restore(layout: List<String>) {
        val words = layout.firstOrNull()?.split(' ', limit = 3) ?: return
        val (panes, active) = words.take(2).mapNotNull(String::toIntOrNull).takeIf { it.size == 2 } ?: return
        space.split(panes.coerceIn(1, maxPanes))
        val all = screens(layout).map { screen -> screen?.let { (host, display) -> Session(this, this, host.address, display, host.name, host.platform).also(space::add) } }
        if (sessions.isEmpty()) return space.split(1)
        words.getOrNull(2)?.let(Arrangement::read)?.let { arrange(it, all) }
        all.getOrNull(active)?.let(space::show)
        showSessions()
    }

    /** Without the places of screens that are gone. False when nothing is left of it or this phone cannot run so many. */
    private fun arrange(plan: Part, all: List<Session?>): Boolean {
        var left: Part? = plan
        for (number in Arrangement.numbers(plan)) if (number >= 0 && all.getOrNull(number) == null) left = left?.let { Arrangement.without(it, number) }
        val rest = left?.takeIf { Arrangement.numbers(it).run { size <= maxPanes && any { number -> number >= 0 } } } ?: return false
        space.arrange(rest, all)
        return true
    }

    /** A widget on the home screen was pressed: its screens fill the panes, and what else is open stays in the tabs. */
    private fun openWidget(intent: Intent) {
        if (intent.action != ScreensWidget.OPEN) return
        val id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, 0)
        val widget = Settings.widget(id).orEmpty()
        val screens = screens(widget)
        // Its computers were taken off the list.
        if (screens.all { it == null }) return startActivity(Intent(this, WidgetActivity::class.java).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id))
        space.split(1)
        val all = screens.map { screen -> screen?.let { (host, display) -> sessionOf(host, display) } }
        val plan = widget.firstOrNull { it.startsWith(ScreensWidget.PLAN) }?.let { Arrangement.read(it.removePrefix(ScreensWidget.PLAN)) }
        // The same screen twice, as when the monitor looked at last is also chosen by itself, has one place.
        if (plan == null || all.filterNotNull().run { size != distinct().size } || !arrange(plan, all)) all.filterNotNull().distinct().take(maxPanes).let { space.arrange(Arrangement.even(it.size), it) }
        showSessions()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Only a fresh activity has it all, but that would end the sessions, so it waits for them.
        val theme = newConfig.uiMode != lastConfig.uiMode || newConfig.locales != lastConfig.locales || newConfig.fontScale != lastConfig.fontScale
        lastConfig = Configuration(newConfig)
        if (theme) if (sessions.isEmpty()) recreate() else {
            recreateWhenIdle = true
            renewList()
            sessions.forEach(Session::applySettings) // the language
        }
        if (newConfig.hardKeyboardHidden == Configuration.HARDKEYBOARDHIDDEN_YES) sessions.forEach { it.keys.releaseAll() }
        // Posted: enableEdgeToEdge resets the bar icons to the theme after every change.
        binding.root.post(::renderSessions)
    }

    private lateinit var lastConfig: Configuration

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        @Suppress("DEPRECATION") // Still delivered on Android 13 and older.
        if (level == TRIM_MEMORY_RUNNING_CRITICAL) sessions.filter { it !in space.panes }.forEach(Session::park)
    }

    // --- Screens ---------------------------------------------------------------------------------------

    fun open(host: SavedHost, displayId: String?) {
        // The list starts with the computer used last.
        Settings.hosts = Settings.hosts.sortedByDescending { it.address == host.address }
        val existing = sessions.firstOrNull { it.address == host.address && (displayId == null || it.displayId == displayId) }
        if (existing != null) space.show(existing) else space.add(Session(this, this, host.address, displayId, host.name, host.platform))
        showSessions()
    }

    /** The first run has its own two buttons. */
    fun renderAdd() {
        start.addButton.isVisible = !binding.sessionScreen.isVisible && Settings.hosts.isNotEmpty()
    }

    /** The list shows each computer as it was left. */
    private fun rememberScreens() {
        if (!binding.sessionScreen.isVisible) return
        if (sessions.size > 1) Settings.layout = layout()
        for (session in space.panes.filterNotNull()) {
            Settings.updateHost(session.address) { it.copy(display = session.displayId ?: it.display) }
            if (Settings.thumbnails) session.picture { computers.thumbnails.save(session.address, it); computers.render() }
        }
    }

    private fun sessionOf(host: SavedHost, display: String?) =
        sessions.firstOrNull { it.address == host.address && (display == null || it.displayId == display) }
            ?: Session(this, this, host.address, display ?: host.display, host.name, host.platform).also(space::add)

    /** Every monitor of a computer, in equal parts or as they stand on its desk. Those without room are in the tabs. */
    fun openAll(host: SavedHost, displays: List<DisplayInfo>, plan: Part? = null) {
        val all = displays.map { sessionOf(host, it.id) }
        if (plan == null || !arrange(plan, all)) all.take(maxPanes).let { space.arrange(Arrangement.even(it.size), it) }
        Settings.hosts = Settings.hosts.sortedByDescending { it.address == host.address }
        showSessions()
    }

    /** As on the desk where the computer says so, otherwise in equal parts. */
    fun openAllPlaced(host: SavedHost, displays: List<DisplayInfo>) =
        openAll(host, displays, if (displays.size <= maxPanes) Arrangement.likeMonitors(displays.map { it.place }) else null)

    /** The choices for all monitors of one computer. */
    fun offerAll(sheet: Sheet, host: SavedHost, displays: List<DisplayInfo>) {
        if (displays.size < 2) return
        if (displays.size <= maxPanes) Arrangement.likeMonitors(displays.map { it.place })?.let { sheet.row(getString(R.string.monitors_placed), getString(R.string.monitors_placed_body)) { openAll(host, displays, it) } }
        sheet.row(getString(R.string.open_all_monitors)) { openAll(host, displays) }
    }

    fun close(session: Session) {
        rememberScreens()
        space.close(session) // first, or parking would find it on screen and start it again
        session.park()
        binding.panes.removeView(session.view)
        if (sessions.isEmpty()) {
            space.split(1)
            showList()
            if (recreateWhenIdle) recreate()
        } else renderSessions()
    }

    fun showSessions() {
        if (!binding.sessionScreen.isVisible) TapGuard.arm()
        binding.sessionScreen.isVisible = true
        start.listScreen.isVisible = false
        renderAdd()
        renderSessions()
    }

    private fun showList() {
        rememberScreens()
        TapGuard.arm()
        if (mouse.active) mouse.stop()
        setFullscreen(false)
        current?.releaseKeys()
        binding.sessionScreen.isVisible = false
        start.listScreen.isVisible = true
        renderAdd()
        renderSessions()
    }

    fun split(count: Int, beside: Boolean? = null) {
        space.split(count, beside = beside)
        renderSessions()
    }

    /** All panes run at once, each with a decoder and a page. */
    private val maxPanes get() = liveLimit.coerceAtMost(Arrangement.MAX)

    private var shownPane: Session? = null

    private fun renderSessions() {
        val showing = binding.sessionScreen.isVisible
        val active = current
        if (shownPane !== active) {
            // DESIGN.md: a tile that loses the focus lets go of every key.
            shownPane?.releaseKeys()
            shownPane = active
            inBar = false
            binding.keyRow.clear()
        }
        val visible = if (showing && running) space.panes.filterNotNull() else emptyList()
        visible.filter { it.problem == null }.forEach(Session::start)
        space.overLimit(liveLimit) { !it.parked }.forEach(Session::park)
        for (session in sessions) session.applyPane(audible = session in visible, active = session === active)

        showPanes()
        if (showing && !binding.panes.isFocused && !keysInBar) active?.webView?.let { if (!it.isFocused) it.requestFocus() }
        renderTabs()
        binding.keyRow.platform = active?.platform
        renderPad()
        val connected = visible.any { it.state?.calm == true }
        window.run { if (connected) addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) else clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
        systemKeys.capture(showing && keysToComputer && active?.takesKeys == true)
        back.isEnabled = showing || sessions.isNotEmpty()
        WindowCompat.getInsetsController(window, binding.root).run {
            val night = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
            isAppearanceLightStatusBars = !showing && !night
            isAppearanceLightNavigationBars = !showing && !night
        }
        if (computers.openCount != sessions.size) computers.openCount = sessions.size
    }

    private fun showPanes() = binding.panes.show(space.panes.mapIndexed { index, session -> session?.view ?: placeholder(index) }, space.active, space.arrangement)

    /** Running screens, the visible ones included. Each holds a decoder and a page. */
    private val liveLimit: Int by lazy {
        val manager = getSystemService(ActivityManager::class.java)
        val memory = ActivityManager.MemoryInfo().also(manager::getMemoryInfo).totalMem
        if (manager.isLowRamDevice || memory < 4_000_000_000) 2 else if (memory < 7_000_000_000) 4 else 6
    }

    private val placeholders = HashMap<Int, View>()
    private fun placeholder(pane: Int): View = placeholders.getOrPut(pane) {
        FrameLayout(this).apply {
            setBackgroundColor(getColor(R.color.stage))
            fun button(text: Int, style: Int, action: () -> Unit) = MaterialButton(context, null, style).apply {
                setText(text)
                setTextColor(getColor(R.color.on_stage))
                setOnClickListener { action() }
            }
            addView(LinearLayout(context).apply {
                orientation = LinearLayout.VERTICAL
                gravity = android.view.Gravity.CENTER_HORIZONTAL
                addView(button(R.string.pick_screen, com.google.android.material.R.attr.materialButtonOutlinedStyle) { space.activate(pane); showList() })
                addView(button(R.string.remove_place, androidx.appcompat.R.attr.borderlessButtonStyle) { space.remove(pane); renderSessions() })
            }, FrameLayout.LayoutParams(FrameLayout.LayoutParams.WRAP_CONTENT, FrameLayout.LayoutParams.WRAP_CONTENT, android.view.Gravity.CENTER))
        }
    }

    /** On an upright phone the names of the computers need the bar; its buttons are under "more". */
    private val roomy get() = resources.configuration.screenWidthDp >= 600

    private fun renderTabs() {
        binding.tabs.removeAllViews()
        for (button in listOf(binding.splitButton, binding.fullscreenButton)) button.isVisible = roomy
        val size = binding.root.dp(48)
        val closable = roomy || sessions.size == 1
        val room = resources.configuration.screenWidthDp - if (roomy) 200 else 100
        val nameWidth = (room / sessions.size.coerceAtLeast(1) - if (closable) 72 else 24).coerceIn(90, 220)
        for (session in sessions) {
            val selected = session === current
            val status = getString(when {
                session.problem != null -> R.string.status_attention
                session.parked -> R.string.status_paused
                session.state?.calm == true -> R.string.status_connected
                session.state?.phase in listOf(Phase.AUTH, Phase.LOCKED, Phase.FAILED) -> R.string.status_attention
                else -> R.string.status_connecting
            })
            val tab = LinearLayout(this).apply {
                gravity = android.view.Gravity.CENTER_VERTICAL
                setBackgroundResource(R.drawable.tab)
                slim(5)
                isSelected = selected
                contentDescription = "${session.title}, $status"
                setOnClickListener { space.show(session); renderSessions() }
                dragsOnLongPress(session)
                addView(View(context).apply {
                    setBackgroundResource(R.drawable.dot)
                    background.mutate().setTint(getColor(when (status) {
                        getString(R.string.status_connected) -> R.color.stage_ready
                        getString(R.string.status_attention) -> R.color.stage_attention
                        else -> R.color.stage_waiting
                    }))
                }, LinearLayout.LayoutParams(size / 6, size / 6).apply { marginStart = size / 4 })
                // The monitor has its own line: with both on one, a phone cuts off just that.
                addView(LinearLayout(context).apply {
                    orientation = LinearLayout.VERTICAL
                    setPadding(dp(8), 0, if (selected && closable) 0 else dp(14), 0)
                    fun line(value: String, size: Float, color: Int) = addView(TextView(context).apply {
                        text = value
                        textSize = size
                        includeFontPadding = false
                        setTextColor(getColor(color))
                        maxLines = 1
                        maxWidth = dp(nameWidth)
                        ellipsize = android.text.TextUtils.TruncateAt.END
                    })
                    line(session.savedName, 14f, R.color.on_stage)
                    session.monitor?.let { line(getString(R.string.monitor_number, it), 11f, R.color.stage_waiting) }
                })
                if (selected && closable) addView(ImageButton(context).apply {
                    setImageResource(R.drawable.ic_close)
                    setColorFilter(getColor(R.color.on_stage))
                    setBackgroundResource(android.R.color.transparent)
                    scaleType = android.widget.ImageView.ScaleType.CENTER_INSIDE
                    setPadding(dp(16), dp(16), dp(16), dp(16))
                    contentDescription = getString(R.string.close_session, session.title)
                    setOnClickListener { close(session) }
                }, LinearLayout.LayoutParams(size, size))
            }
            binding.tabs.addView(tab, LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, size).apply { marginEnd = size / 12 })
            if (selected) binding.tabScroll.post { binding.tabScroll.smoothScrollTo(tab.left - size, 0) }
        }
    }

    private fun showSplit() {
        val sheet = Sheet(this, getString(R.string.split))
        sheet.note(getString(R.string.split_hint))
        sheet.row(getString(R.string.split_one)) { split(1) }
        sheet.row(getString(R.string.split_beside)) { split(2, true) }
        sheet.row(getString(R.string.split_stacked)) { split(2, false) }
        if (maxPanes > 2) sheet.row(getString(R.string.split_three)) { split(3) }
        if (maxPanes > 3) sheet.row(getString(R.string.split_four)) { split(4) }
        current?.let { offerAll(sheet, SavedHost(it.address, it.savedName, it.platform), it.state?.displays.orEmpty()) }
        if (ScreensWidget.canPlace(this)) sheet.row(getString(R.string.split_keep), getString(R.string.split_keep_body), icon = R.drawable.ic_widget) { keepAsWidget() }
        sheet.show()
    }

    /** What is on screen now, for a button on the home screen. */
    private fun keepAsWidget() {
        val shown = space.panes.filterNotNull()
        val plan = Arrangement.without(Arrangement.number(space.arrangement) { pane -> shown.indexOf(space.panes[pane]) }, -1)
        WidgetActivity.start(this, shown.map { "${it.address.origin}\n${it.displayId?.takeIf { _ -> it.state?.displays?.size != 1 }.orEmpty()}" }, plan)
    }

    private fun showMore() {
        val session = current ?: return
        val sheet = Sheet(this, session.title)
        fun item(title: Int, icon: Int, action: () -> Unit) = sheet.row(getString(title), icon = icon, action = action)
        if (!roomy) {
            item(R.string.split, R.drawable.ic_split) { showSplit() }
            item(R.string.fullscreen, R.drawable.ic_fullscreen) { setFullscreen(true) }
            sheet.line()
        }
        item(R.string.send_files, R.drawable.ic_upload) { sendTarget = session; filesToSend.launch(arrayOf("*/*")) }
        item(if (session.muted) R.string.unmute else R.string.mute, if (session.muted) R.drawable.ic_sound_on else R.drawable.ic_sound_off) { session.setMuted(!session.muted, true) }
        val watching = session.state?.watching == true
        item(if (watching) R.string.watch_off else R.string.watch_on, if (watching) R.drawable.ic_mouse else R.drawable.ic_eye) {
            session.setWatching(!watching) { if (!it) tell(R.string.watch_old) }
        }
        if (hasMouse()) item(R.string.capture_mouse, R.drawable.ic_mouse) {
            mouse.start()
            tell(R.string.capture_mouse_hint)
        }
        sheet.line()
        item(R.string.reconnect, R.drawable.ic_refresh) { session.restart() }
        item(R.string.help, R.drawable.ic_help) { showHelp() }
        item(R.string.close_this, R.drawable.ic_close) { close(session) }
        sheet.show()
    }

    override fun showHelp() = Help(this).show()

    /** The button of the help pages. */
    fun tryAgain() {
        if (binding.sessionScreen.isVisible) current?.restart() else computers.refresh()
    }

    /** A line that comes and goes by itself and is in nobody's way, the viewer's buttons at the bottom included. */
    private fun tell(text: CharSequence, length: Int = Snackbar.LENGTH_LONG) =
        Snackbar.make(binding.root, text, length).setAnchorView((if (strip) binding.keyRow else binding.dockRoom).takeIf { binding.sessionScreen.isVisible }).apply {
            // The root keeps the insets for itself, so the notice would lie under the buttons beside a turned phone.
            ViewCompat.getRootWindowInsets(binding.root)?.let { ViewCompat.dispatchApplyWindowInsets(view, it) }
            show()
        }

    private fun tell(text: Int) = tell(getString(text))

    private fun hasMouse() = InputDevice.getDeviceIds().any { id ->
        InputDevice.getDevice(id)?.let { it.supportsSource(InputDevice.SOURCE_MOUSE) && !it.isVirtual } == true
    }

    private fun setFullscreen(on: Boolean) {
        if (fullscreen == on) return
        fullscreen = on
        binding.panes.fullscreen = on
        binding.revealButton.isVisible = on
        renderBars()
        ViewCompat.requestApplyInsets(binding.root)
    }

    /** Typing on a phone held sideways leaves a strip of the picture, which gets the room of the bars too. */
    private var strip = false

    private fun renderBars() {
        binding.sessionBar.isVisible = !fullscreen && !strip
        WindowCompat.getInsetsController(window, binding.root).run {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            if (!fullscreen) show(WindowInsetsCompat.Type.navigationBars())
            if (fullscreen) hide(WindowInsetsCompat.Type.systemBars())
            else if (strip) hide(WindowInsetsCompat.Type.statusBars())
            else show(WindowInsetsCompat.Type.statusBars())
        }
    }

    private var keyRowWanted = false

    /** Always there above the phone's keyboard, which has no Esc or Ctrl; otherwise when asked for. */
    private fun renderKeyRow(typing: Boolean = ViewCompat.getRootWindowInsets(binding.root)?.isVisible(WindowInsetsCompat.Type.ime()) == true) {
        val row = binding.keyRow
        val closed = row.typing && !typing
        row.typing = typing
        // A modifier that stays on changes every click, so it stays in sight with its way out.
        val show = keyRowWanted || typing || row.locked
        if (closed && !keyRowWanted || row.isVisible && !show) row.dropOnce()
        row.isVisible = show
        if (closed) row.showLocked()
    }

    private fun renderPad() {
        binding.keyPad.isVisible = Settings.padShown && current?.state?.calm == true
    }

    private fun applyInsets(insets: WindowInsetsCompat): WindowInsetsCompat {
        val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
        val keyboard = insets.getInsets(WindowInsetsCompat.Type.ime())
        start.listScreen.updatePadding(left = bars.left, top = bars.top, right = bars.right, bottom = maxOf(bars.bottom, keyboard.bottom))
        (start.addButton.layoutParams as android.view.ViewGroup.MarginLayoutParams).run {
            bottomMargin = binding.root.dp(16) + bars.bottom
            marginEnd = binding.root.dp(16) + bars.right
        }
        val typing = insets.isVisible(WindowInsetsCompat.Type.ime())
        renderKeyRow(typing)
        val flat = typing && binding.sessionScreen.isVisible && resources.configuration.screenHeightDp < 480
        if (strip != flat) {
            strip = flat
            // Together with the keyboard: a page that is higher for a moment takes the bar for a keyboard.
            binding.sessionBar.isVisible = !fullscreen && !strip
            binding.root.post(::renderBars)
        }
        // Full screen uses the area around the camera too; the viewer keeps its own buttons clear of it.
        val stage = if (fullscreen) Insets.NONE else bars
        binding.sessionScreen.updatePadding(stage.left, stage.top, stage.right, maxOf(stage.bottom, keyboard.bottom))
        if (!fullscreen) return WindowInsetsCompat.CONSUMED
        return WindowInsetsCompat.Builder(insets).setInsets(WindowInsetsCompat.Type.ime(), Insets.NONE).build()
    }

    // --- Keys and mouse --------------------------------------------------------------------------------

    override fun dispatchKeyEvent(event: KeyEvent): Boolean {
        lastInput = SystemClock.uptimeMillis()
        return onHardwareKey(event) || super.dispatchKeyEvent(event)
    }

    private fun onHardwareKey(event: KeyEvent): Boolean {
        // Before Android 13 Back arrives as a key, and the phone's keyboard would take it.
        if (event.keyCode == KeyEvent.KEYCODE_BACK && keySheet.shown != null) {
            if (event.action == KeyEvent.ACTION_UP) keySheet.shown?.dismiss()
            return true
        }
        // Some phones turn the right mouse button into Back. The page already got the click.
        if (event.keyCode == KeyEvent.KEYCODE_BACK && event.isFromSource(InputDevice.SOURCE_MOUSE)) return true
        val session = current
        if (session == null || !binding.sessionScreen.isVisible || !isHardware(event)) return false
        lastInput = SystemClock.uptimeMillis()
        if (event.scanCode == SCAN_F12 && event.isCtrlPressed && event.isAltPressed && event.isShiftPressed) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) toggleKeys()
            return true
        }
        if (event.scanCode == SCAN_M && event.isCtrlPressed && event.isAltPressed && event.isShiftPressed && !event.isMetaPressed) {
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) leadToBars(session)
            return true
        }
        if (keysInBar) {
            if (event.keyCode != KeyEvent.KEYCODE_ESCAPE) return false
            if (event.action == KeyEvent.ACTION_UP) session.webView?.requestFocus()
            return true
        }
        if (!keysToComputer || !session.takesKeys) return false
        return when (event.action) {
            KeyEvent.ACTION_DOWN -> session.keys.down(event.deviceId, event.keyCode, event.scanCode, event.metaState)
            KeyEvent.ACTION_UP -> session.keys.up(event.deviceId, event.keyCode, event.scanCode, event.metaState)
            else -> false
        }
    }

    /** DESIGN.md: first to the app's bar, from there to the viewer's own. */
    private fun leadToBars(session: Session) {
        session.releaseKeys()
        inBar = binding.sessionBar.isVisible && !keysInBar
        if (inBar) binding.listButton.requestFocusFromTouch() else session.focusToolbar()
    }

    /** Asked for: Android also hands the focus to the bar when a screen that had it goes away. */
    private var inBar = false
    private val keysInBar get() = inBar && binding.sessionBar.hasFocus()

    /** Soft keyboards also send key events; those belong to the page's text field. */
    private fun isHardware(event: KeyEvent) =
        event.scanCode != 0 && event.deviceId != KeyCharacterMap.VIRTUAL_KEYBOARD && event.flags and KeyEvent.FLAG_SOFT_KEYBOARD == 0

    private fun toggleKeys() {
        keysToComputer = !keysToComputer
        current?.releaseKeys()
        renderSessions()
        tell(if (keysToComputer) R.string.keys_to_computer else R.string.keys_to_phone)
    }

    /** The key row. */
    private fun pressKeys(codes: List<String>, latched: List<String>) {
        lastInput = SystemClock.uptimeMillis()
        val session = current ?: return
        if (session.takesKeys) return session.press(codes, latched)
        // A viewer without the bridge still understands ordinary key events.
        val events = (latched + codes).distinct().mapNotNull(HardwareKeys::keyCodeFor)
        val down = SystemClock.uptimeMillis()
        val states = events.runningFold(0) { state, key -> state or metaOf(key) }
        fun send(action: Int, key: Int, state: Int) = session.webView?.dispatchKeyEvent(KeyEvent(down, SystemClock.uptimeMillis(), action, key, 0, state))
        events.forEachIndexed { index, key -> send(KeyEvent.ACTION_DOWN, key, states[index + 1]) }
        for (index in events.indices.reversed()) send(KeyEvent.ACTION_UP, events[index], states[index])
    }

    private fun metaOf(key: Int) = when (key) {
        KeyEvent.KEYCODE_CTRL_LEFT -> KeyEvent.META_CTRL_ON or KeyEvent.META_CTRL_LEFT_ON
        KeyEvent.KEYCODE_ALT_LEFT -> KeyEvent.META_ALT_ON or KeyEvent.META_ALT_LEFT_ON
        KeyEvent.KEYCODE_SHIFT_LEFT -> KeyEvent.META_SHIFT_ON or KeyEvent.META_SHIFT_LEFT_ON
        KeyEvent.KEYCODE_META_LEFT -> KeyEvent.META_META_ON or KeyEvent.META_META_LEFT_ON
        else -> 0
    }

    override fun dispatchTouchEvent(event: MotionEvent): Boolean {
        lastInput = SystemClock.uptimeMillis()
        return TapGuard.swallows(event) || super.dispatchTouchEvent(event)
    }

    override fun onPointerCaptureChanged(hasCapture: Boolean) {
        super.onPointerCaptureChanged(hasCapture)
        mouse.changed(hasCapture)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        // A WebView that holds the focus while the window gets it back never reports a hovering mouse again
        // (seen in WebView 124, also with an empty page), so it gives the focus away for that moment.
        val web = current?.webView
        if (hasFocus) {
            // The views hear of it only after this.
            binding.panes.post {
                if (binding.panes.isFocused) current?.webView?.requestFocus()
                binding.panes.isFocusableInTouchMode = false
                mouse.windowFocused()
            }
            return
        }
        // Not with the phone's keyboard open, which would close: a phone that is turned loses the focus for a moment too.
        if (web?.isFocused == true && !binding.keyRow.typing) {
            binding.panes.isFocusableInTouchMode = true
            binding.panes.requestFocus()
        }
        current?.releaseKeys()
        binding.keyRow.clear()
    }

    // --- What a session asks for -------------------------------------------------------------------------

    override val viewerLanguage: String get() = getString(R.string.language_code)

    override fun onStateChanged(session: Session) {
        if (session === current && session.state?.phase != Phase.CONNECTED) binding.keyRow.clear()
        renderSessions()
    }

    override fun onModifiers(session: Session, held: List<String>) {
        if (session === current) binding.keyRow.pageHolds(held)
    }

    override fun showKeyboard(session: Session) {
        if (session !== current || !binding.sessionScreen.isVisible || !hasWindowFocus()) return
        session.webView?.requestFocus()
        WindowCompat.getInsetsController(window, binding.root).show(WindowInsetsCompat.Type.ime())
    }

    override fun toggleKeyRow(session: Session) {
        if (session !== current) return
        keyRowWanted = !keyRowWanted
        renderKeyRow()
    }

    /** Changed outside the page: every screen hears of it. */
    fun settingsChanged() = sessions.forEach(Session::applySettings)

    override fun onKeySettings(session: Session, chosen: BridgeMessage.KeySettings) {
        if (session !== current || !hasWindowFocus()) return
        Settings.keymap = chosen.keymap
        Settings.capsHangul = chosen.capsHangul
        Settings.typedText = chosen.typedText
        sessions.filter { it !== session }.forEach(Session::applySettings)
    }

    override fun openDisplay(session: Session, displayId: String) {
        Settings.hosts.firstOrNull { it.address == session.address }?.let { open(it, displayId) }
    }

    override fun openOutside(url: String) {
        val uri = url.toUri()
        if (uri.scheme != "https" && uri.scheme != "http") return
        runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri).addCategory(Intent.CATEGORY_BROWSABLE)) }
    }

    /** Only the screen in use may look at the clipboard, and only right after the person did something. */
    override fun readClipboard(session: Session): String? {
        val recent = SystemClock.uptimeMillis() - lastInput < 10_000
        if (session !== current || !binding.sessionScreen.isVisible || !hasWindowFocus() || !recent) return null
        val clip = getSystemService(ClipboardManager::class.java).primaryClip ?: return ""
        val text = if (clip.itemCount > 0) clip.getItemAt(0).coerceToText(this).toString() else ""
        return text.take(BridgeMessage.MAX_CLIPBOARD)
    }

    override fun writeClipboard(session: Session, text: String): Boolean {
        if (session !in space.panes || !binding.sessionScreen.isVisible || !hasWindowFocus()) return false
        getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText(null, text))
        return true
    }

    override fun chooseFiles(callback: ValueCallback<Array<Uri>>, intent: Intent): Boolean {
        fileCallback?.onReceiveValue(null)
        fileCallback = callback
        return runCatching { fileChooser.launch(intent) }.onFailure { fileCallback = null }.isSuccess
    }

    fun send(address: HostAddress, files: List<Uri>) {
        val progress = tell(getString(R.string.sending_files), Snackbar.LENGTH_INDEFINITE)
        val transfer = UUID.randomUUID().toString()
        lifecycleScope.launch {
            var failed: String? = null
            for (file in files) {
                runCatching { Transfers.upload(this@MainActivity, address, file, transfer) }.onFailure {
                    if (it is CancellationException) throw it
                    failed = Transfers.describe(this@MainActivity, file).first
                }
                if (failed != null) break
            }
            progress.dismiss()
            val text = failed?.let { getString(R.string.send_failed, it) } ?: resources.getQuantityString(R.plurals.sent_files, files.size, files.size)
            tell(text)
        }
    }

    override fun download(session: Session, url: String, disposition: String?, mimeType: String?) {
        if (Build.VERSION.SDK_INT < 29 && ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
            storage.launch(Manifest.permission.WRITE_EXTERNAL_STORAGE)
            tell(R.string.storage_needed)
            return
        }
        val name = Transfers.fileName(url, disposition, mimeType)
        val progress = tell(getString(R.string.downloading, name), Snackbar.LENGTH_INDEFINITE)
        lifecycleScope.launch {
            val saved = runCatching { Transfers.download(this@MainActivity, session.address, url, name, mimeType) }
            progress.dismiss()
            saved.exceptionOrNull()?.let { if (it is CancellationException) throw it }
            val uri = saved.getOrNull()
            tell(if (uri != null) getString(R.string.downloaded, name) else getString(R.string.download_failed)).apply {
                if (uri?.scheme == "content") setAction(R.string.open) {
                    runCatching { startActivity(Intent(Intent.ACTION_VIEW, uri).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)) }
                }
            }
        }
    }

    private companion object {
        const val OPEN = "open"
        const val SCAN_F12 = 88
        const val SCAN_M = 50
    }
}
