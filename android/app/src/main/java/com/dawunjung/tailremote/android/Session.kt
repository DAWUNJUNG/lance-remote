package com.dawunjung.tailremote.android

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.http.SslError
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.view.ContextThemeWrapper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.PermissionRequest
import android.webkit.RenderProcessGoneDetail
import android.webkit.SslErrorHandler
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.isVisible
import androidx.webkit.JavaScriptReplyProxy
import androidx.webkit.WebViewCompat
import androidx.webkit.WebViewFeature
import com.google.android.material.button.MaterialButton
import java.io.ByteArrayInputStream
import java.io.IOException
import org.json.JSONObject

/** What a session needs from the screen it lives in. */
interface SessionHost {
    fun onStateChanged(session: Session)
    fun onKeySettings(session: Session, chosen: BridgeMessage.KeySettings)
    fun onModifiers(session: Session, held: List<String>)
    fun showKeyboard(session: Session)
    fun toggleKeyRow(session: Session)
    fun showHelp()
    fun chooseFiles(callback: ValueCallback<Array<android.net.Uri>>, intent: Intent): Boolean
    fun download(session: Session, url: String, disposition: String?, mimeType: String?)
    fun openOutside(url: String)
    fun openDisplay(session: Session, displayId: String)
    fun readClipboard(session: Session): String?
    fun writeClipboard(session: Session, text: String): Boolean
    val viewerLanguage: String
}

/**
 * One remote screen: a WebView on the computer's own origin running the viewer bundled in the app.
 * The computer is not trusted. It only answers the API, so no page or script of its own ever gets the
 * bridge. The page can only navigate within the viewer, certificate errors always
 * stop the connection, and its requests to the app are checked in [BridgeMessage].
 */
class Session(private val host: SessionHost, private val context: android.content.Context, val address: HostAddress, var displayId: String?, val savedName: String, savedPlatform: String?) {
    enum class Problem(val text: Int, val log: Int) {
        CERTIFICATE(R.string.problem_certificate, R.string.log_certificate), STOPPED(R.string.problem_stopped, R.string.log_stopped),
        WEBVIEW(R.string.problem_webview, R.string.log_webview), SILENT(R.string.problem_silent, R.string.log_silent)
    }

    val view = FrameLayout(context).apply { setBackgroundColor(Color.BLACK) }
    var webView: WebView? = null
        private set
    var state: ViewerState? = null
        private set
    var problem: Problem? = null
        private set
    var muted = false
        private set
    val platform: String? get() = state?.hostPlatform ?: startPlatform
    private val startPlatform = savedPlatform
    private var editing = false
    private var lastCrash = 0L

    private val main = Handler(Looper.getMainLooper())

    /** Closed to save memory or battery; [start] brings it back. */
    val parked: Boolean get() = webView == null

    /** The viewer takes keys itself; otherwise they go to the page as ordinary key events. */
    val takesKeys: Boolean get() = state?.phase == Phase.CONNECTED && !editing

    val keys = HeldKeys { js("window.trViewer&&trViewer.nativeKey(${it.toJson()})") }

    private var parkedMonitor: Int? = null

    /** Which monitor this is, where there are several. */
    val monitor: Int?
        get() {
            val displays = (state ?: return parkedMonitor).displays.orEmpty()
            return displays.indexOfFirst { it.id == displayId }.takeIf { displays.size > 1 && it >= 0 }?.plus(1)
        }

    val title: String get() = monitor?.let { "$savedName · $it" } ?: savedName

    private val problemText = TextView(context).apply {
        setTextColor(context.getColor(R.color.on_stage))
        textSize = 16f
        gravity = Gravity.CENTER
    }
    private val problemView = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        setPadding(dp(24), dp(24), dp(24), dp(24))
        setBackgroundColor(context.getColor(R.color.stage))
        addView(problemText, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        addView(MaterialButton(context).apply {
            setText(R.string.reconnect)
            setOnClickListener { restart() }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT).apply { topMargin = dp(16) })
        addView(MaterialButton(context, null, androidx.appcompat.R.attr.borderlessButtonStyle).apply {
            setText(R.string.help)
            setTextColor(context.getColor(R.color.stage_active))
            setOnClickListener { host.showHelp() }
        }, LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        isVisible = false
    }

    init {
        view.addView(problemView, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
    }

    fun restart() {
        park()
        start()
    }

    fun start() {
        if (webView != null) return
        showProblem(null)
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER) ||
            !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)
        ) return showProblem(Problem.WEBVIEW)
        val web = createWebView()
        webView = web
        view.addView(web, 0, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        web.loadUrl(address.displayUrl(displayId))
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createWebView() = WebView(ContextThemeWrapper(context, R.style.Theme_TailRemote_Stage)).apply {
        setBackgroundColor(Color.BLACK)
        overScrollMode = View.OVER_SCROLL_NEVER
        isVerticalScrollBarEnabled = false
        isHorizontalScrollBarEnabled = false
        settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            // The viewer lays itself out; a larger system font would push its buttons off the screen.
            textZoom = 100
            setSupportZoom(false)
        }
        webViewClient = Client()
        webChromeClient = Chrome()
        setDownloadListener { url, _, disposition, mimeType, _ ->
            if (WebAssets.isOrigin(url, address)) host.download(this@Session, url, disposition, mimeType)
        }
        val origins = setOf(address.origin)
        WebViewCompat.addWebMessageListener(this, "trAndroid", origins) { _, message, _, isMainFrame, reply ->
            if (isMainFrame) onMessage(BridgeMessage.parse(message.data), reply)
        }
        val settings = Settings.forViewer(host.viewerLanguage)
        WebViewCompat.addDocumentStartJavaScript(this, BRIDGE.replace("SETTINGS", settings), origins)
    }

    /** Ends the connection and frees the memory, keeping the tab. */
    fun park() {
        val web = webView ?: return
        webView = null
        parkedMonitor = monitor
        state = null
        editing = false
        keys.releaseAll()
        view.removeView(web)
        // pagehide tells the computer that this viewer is gone.
        web.loadUrl("about:blank")
        // Not through the view, which runs nothing once it is taken off.
        main.postDelayed({ web.destroy() }, 300)
        host.onStateChanged(this)
    }

    fun js(script: String) {
        webView?.evaluateJavascript(script, null)
    }

    fun setMuted(value: Boolean, audible: Boolean) {
        muted = value
        applyPane(audible, active = true)
    }

    /** [done] is told false by the page of an older computer, which cannot. */
    fun setWatching(on: Boolean, done: (Boolean) -> Unit) {
        webView?.evaluateJavascript("!!(window.trViewer&&trViewer.setWatching)&&(trViewer.setWatching($on),true)") { done(it == "true") }
    }

    /** Hidden screens are silent, and beside another only the [active] one shows its controls. */
    fun applyPane(audible: Boolean, active: Boolean) = js("window.trViewer&&(trViewer.setMuted(${muted || !audible}),window.trActive!==$active&&trViewer.setActive(window.trActive=$active))")

    fun applySettings() = js("window.trViewer&&trViewer.setSettings(${Settings.forViewer(host.viewerLanguage)})")

    /**
     * Keys of the on-screen row, pressed in order and released in reverse. The row is labelled like the
     * computer's own keyboard, so shortcuts are not translated the way a phone keyboard's are. The page
     * already holds [latched] and adds them itself.
     */
    fun press(codes: List<String>, latched: List<String> = emptyList()) {
        val combo = when (codes.singleOrNull()) { "Lang1" -> "hangul"; "Lang2" -> "hanja"; else -> null }
        if (combo != null) return js("trViewer.combo('$combo')")
        keys.releaseAll()
        // Windows takes this one from its own service only.
        if ((latched + codes).toSet() == setOf("ControlLeft", "AltLeft", "Delete") && platform == "windows") return js("trViewer.combo('ctrl-alt-del')")
        // One key on its own means the same in every key mode.
        if (codes.size > 1) js("trViewer.chord(${codes.joinToString(",", "[", "]") { "'$it'" }})") else keys.press(codes)
    }

    /** Holds or releases a modifier: for the next key, letter or click, or with [lock] until it is released here. */
    fun focusToolbar() {
        webView?.requestFocus()
        js("window.trViewer&&trViewer.focusToolbar&&trViewer.focusToolbar()")
    }

    /** What the viewer offers for this computer beside plain keys, as id and name. */
    fun combos(done: (List<Pair<String, String>>) -> Unit) {
        webView?.evaluateJavascript("window.trViewer&&trViewer.combos?trViewer.combos().map(c=>[c.id,c.label]):[]") { done(RowKeys.combos(it)) }
    }

    fun combo(id: String) = js("window.trViewer&&trViewer.combo('$id')")

    fun toggleModifier(code: String, lock: Boolean = false) = js("window.trViewer&&trViewer.toggleModifier('$code',$lock)")

    /** The remote picture as it is now, small. The page comes from the computer, so the answer is checked. */
    fun picture(done: (ByteArray) -> Unit) {
        if (state?.calm != true) return
        webView?.evaluateJavascript(PICTURE) { answer ->
            if (answer.length > 400_000) return@evaluateJavascript
            val data = answer.trim('"').removePrefix("data:image/jpeg;base64,")
            if (data.length < answer.length - 2) runCatching { java.util.Base64.getDecoder().decode(data) }.getOrNull()?.let(done)
        }
    }

    /** A file is on its way, sent by the app or by the page itself. A page that hangs sends nothing. */
    fun transferring(answer: (Boolean) -> Unit) {
        if (address in Transfers.running) return answer(true)
        val web = webView ?: return answer(false)
        var open = true
        fun once(sending: Boolean) { if (open) { open = false; answer(sending) } }
        web.evaluateJavascript("!!window.trSending&&trSending()") { once(it == "true") }
        main.postDelayed({ once(false) }, ANSWER_LIMIT)
    }

    /** The network or the app came back: check the connection now. */
    fun nudge(reason: String) = js("window.trViewer&&trViewer.nudge('$reason')")

    fun releaseKeys() {
        keys.releaseAll()
        js("window.trViewer&&trViewer.releaseAll()")
    }

    private fun showProblem(value: Problem?) {
        problem = value
        problemView.isVisible = value != null
        if (value != null) {
            problemText.setText(value.text)
            ConnectionLog.add(value.log, address)
            host.onStateChanged(this)
        }
    }

    private fun onMessage(message: BridgeMessage?, reply: JavaScriptReplyProxy) {
        fun answer(id: Int, text: String?) = reply.postMessage(
            JSONObject().put("id", id).apply { if (text == null) put("error", "not allowed") else put("text", text) }.toString()
        )
        when (message) {
            is BridgeMessage.ClipboardRead -> answer(message.id, host.readClipboard(this))
            is BridgeMessage.ClipboardWrite -> answer(message.id, if (host.writeClipboard(this, message.text)) "" else null)
            is BridgeMessage.Editing -> {
                editing = message.active
                if (editing) keys.releaseAll()
            }
            is BridgeMessage.KeySettings -> host.onKeySettings(this, message)
            BridgeMessage.ShowKeyboard -> host.showKeyboard(this)
            BridgeMessage.ToggleKeys -> host.toggleKeyRow(this)
            BridgeMessage.LongPress -> webView?.let(Buzz.PICK::on)
            is BridgeMessage.Modifiers -> host.onModifiers(this, message.codes)
            is BridgeMessage.State -> {
                if (problem == Problem.SILENT) showProblem(null) // only slow
                log(message.state)
                state = message.state
                message.state.displayId?.let { displayId = it }
                host.onStateChanged(this)
            }
            null -> Unit
        }
    }

    private fun log(next: ViewerState) {
        val was = state
        if (was?.phase == next.phase && was.healing == next.healing) return
        ConnectionLog.add(when {
            next.healing -> R.string.log_dropped
            next.phase == Phase.CONNECTED -> R.string.log_connected
            next.phase == Phase.AUTH -> R.string.log_auth
            next.phase == Phase.LOCKED -> R.string.log_locked
            next.phase == Phase.FAILED -> R.string.log_failed
            was?.phase == Phase.CONNECTED -> R.string.log_dropped
            else -> R.string.log_connecting
        }, address)
    }

    private inner class Client : WebViewClient() {
        // Runs on a background thread.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            val url = request.url.toString()
            // A posted form gets here without shouldOverrideUrlLoading. No document comes from the computer, also not below /api/.
            val path = if (request.isForMainFrame && !WebAssets.isViewerPage(url, address)) "" else WebAssets.pathFor(request.method, url, address) ?: return refusal(request)
            val body = try {
                context.assets.open("web/$path")
            } catch (_: IOException) {
                return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
            }
            val headers = mapOf("Cache-Control" to "no-store", "Content-Security-Policy" to POLICY, "X-Content-Type-Options" to "nosniff")
            return WebResourceResponse(WebAssets.mimeType(path), "utf-8", 200, "OK", headers, body)
        }

        /** A name that leads out of Tailscale, such as while that is off, gets nothing that is not encrypted. */
        private fun refusal(request: WebResourceRequest): WebResourceResponse? =
            if (request.url.scheme == "https" || Tailscale.leadsInside(request.url.host.orEmpty())) null
            else WebResourceResponse("application/json", "utf-8", 502, "Bad Gateway", emptyMap(), ByteArrayInputStream("{}".toByteArray()))

        override fun onPageFinished(view: WebView, url: String) {
            if (url == "about:blank") return
            // The viewer reports its state as soon as it runs.
            main.postDelayed({ if (webView === view && state == null && problem == null) showProblem(Problem.SILENT) }, VIEWER_START_LIMIT)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (WebAssets.isViewerPage(url, address)) {
                val display = request.url.takeIf { it.fragment == "tab" && request.isForMainFrame && request.hasGesture() }?.lastPathSegment ?: return false
                host.openDisplay(this@Session, display)
                return true
            }
            if (request.isForMainFrame && request.hasGesture()) host.openOutside(url)
            return true
        }

        override fun onReceivedSslError(view: WebView, handler: SslErrorHandler, error: SslError) {
            handler.cancel()
            if (webView === view) showProblem(Problem.CERTIFICATE)
        }

        // Every session shares one renderer, so this arrives once for each of them.
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            this@Session.view.removeView(view)
            view.destroy()
            if (webView !== view) return true
            webView = null
            parkedMonitor = monitor
            state = null
            val again = SystemClock.elapsedRealtime() - lastCrash < 30_000
            lastCrash = SystemClock.elapsedRealtime()
            if (again) showProblem(Problem.STOPPED) else host.onStateChanged(this@Session)
            return true
        }
    }

    private inner class Chrome : WebChromeClient() {
        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<android.net.Uri>>, params: FileChooserParams): Boolean =
            host.chooseFiles(callback, params.createIntent().putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE))

        override fun onPermissionRequest(request: PermissionRequest) = request.deny()
    }

    private companion object {
        const val VIEWER_START_LIMIT = 12_000L
        const val ANSWER_LIMIT = 4_000L

        /** The viewer uses no frames and no workers; one from the computer would share its origin and so the bridge. */
        const val POLICY = "frame-ancestors 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'"

        const val PICTURE = """(() => {
  const video = document.getElementById('screen');
  if (!video || !video.videoWidth || video.readyState < 2) return '';
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = Math.max(1, Math.min(960, Math.round(480 * video.videoHeight / video.videoWidth)));
  canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL('image/jpeg', 0.7);
})()"""

        /** `window.trNative` of DESIGN.md on top of the origin-restricted message port. */
        const val BRIDGE = """(() => {
  const port = window.trAndroid;
  if (!port || window.top !== window) return;
  const post = (op, extra) => port.postMessage(JSON.stringify({ op, ...extra }));
  const waiting = new Map();
  let held = [];
  let reporting = 0;
  let last = 0;
  port.onmessage = (event) => {
    const answer = JSON.parse(event.data);
    const call = waiting.get(answer.id);
    if (!call) return;
    waiting.delete(answer.id);
    if (answer.error) call.reject(new Error(answer.error)); else call.resolve(answer.text);
  };
  const ask = (op, extra) => new Promise((resolve, reject) => {
    waiting.set(++last, { resolve, reject });
    post(op, { id: last, ...extra });
  });
  window.trNative = {
    kind: 'android',
    clientPlatform: 'android',
    ownsKeyRow: true,
    touch: true,
    settings: SETTINGS,
    clipboardRead: () => ask('clipboardRead'),
    clipboardWrite: (text) => ask('clipboardWrite', { text: String(text) }).then(() => {}),
    state: (state) => post('state', { state }),
    // Once per round of changes: a shortcut takes modifiers off and on again within one.
    modifiers: (codes) => {
      held = [...codes];
      reporting ||= setTimeout(() => { reporting = 0; post('modifiers', { codes: held }); }, 30);
    },
    showKeyboard: () => post('showKeyboard'),
    toggleKeys: () => post('toggleKeys'),
    settingsChanged: (s) => post('settings', { keymap: s.keymap, capsHangul: s.capsHangul, typedText: s.typedText }),
  };
  // The page asks for it when a drag begins. The phone's own feedback follows its settings; a raw buzz does not.
  navigator.vibrate = () => { post('longPress'); return true; };
  // Files the page is sending, and a moment more for the next one. Its own list stands still while hidden.
  const { send } = XMLHttpRequest.prototype;
  let sending = 0;
  let sent = -Infinity;
  XMLHttpRequest.prototype.send = function (body) {
    if (body instanceof Blob) {
      sending++;
      this.addEventListener('loadend', () => { sending--; sent = performance.now(); }, { once: true });
    }
    return send.call(this, body);
  };
  window.trSending = () => sending > 0 || performance.now() - sent < 3000;
  let editing = false;
  const report = () => {
    const field = document.activeElement;
    const now = Boolean(field && field.id !== 'softKeyboard' &&
      (field.matches('textarea, select, [contenteditable], input:not([type=button], [type=checkbox], [type=radio], [type=range])') ||
        (document.querySelector('[data-keys-here]') && field.closest('#toolbar, #touchBar, #panel'))));
    if (now !== editing) post('editing', { active: (editing = now) });
  };
  addEventListener('focusin', report, true);
  addEventListener('focusout', () => setTimeout(report), true);
})();"""
    }
}
