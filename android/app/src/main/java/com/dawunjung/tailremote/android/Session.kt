package com.dawunjung.tailremote.android

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Color
import android.net.http.SslError
import android.os.SystemClock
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
import java.io.IOException
import org.json.JSONObject

/** What a session needs from the screen it lives in. */
interface SessionHost {
    fun onStateChanged(session: Session)
    fun onKeySettings(session: Session, chosen: BridgeMessage.KeySettings)
    fun chooseFiles(callback: ValueCallback<Array<android.net.Uri>>, intent: Intent): Boolean
    fun download(session: Session, url: String, disposition: String?, mimeType: String?)
    fun openOutside(url: String)
    fun readClipboard(session: Session): String?
    fun writeClipboard(session: Session, text: String): Boolean
    val viewerLanguage: String
}

/**
 * One remote screen: a WebView on the computer's own origin running the viewer bundled in the app.
 * The computer is not trusted. The page can only navigate within the viewer, certificate errors always
 * stop the connection, and its requests to the app are checked in [BridgeMessage].
 */
class Session(private val host: SessionHost, private val context: android.content.Context, val address: HostAddress, var displayId: String?, val savedName: String, savedPlatform: String?) {
    enum class Problem(val text: Int) {
        CERTIFICATE(R.string.problem_certificate), STOPPED(R.string.problem_stopped), WEBVIEW(R.string.problem_webview)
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
    private var useHostAssets = false
    private var lastCrash = 0L

    /** Closed to save memory or battery; [start] brings it back. */
    val parked: Boolean get() = webView == null

    /** The viewer takes keys itself; otherwise they go to the page as ordinary key events. */
    val takesKeys: Boolean get() = state?.phase == Phase.CONNECTED && !editing

    val keys = HeldKeys { js("window.trViewer&&trViewer.nativeKey(${it.toJson()})") }

    val title: String
        get() {
            val displays = state?.displays.orEmpty()
            val index = displays.indexOfFirst { it.id == displayId }
            return if (displays.size > 1 && index >= 0) "$savedName · ${index + 1}" else savedName
        }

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
    private fun createWebView() = WebView(context).apply {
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
        state = null
        editing = false
        keys.releaseAll()
        view.removeView(web)
        // pagehide tells the computer that this viewer is gone.
        web.loadUrl("about:blank")
        web.postDelayed({ web.destroy() }, 300)
        host.onStateChanged(this)
    }

    fun js(script: String) {
        webView?.evaluateJavascript(script, null)
    }

    fun setMuted(value: Boolean, audible: Boolean) {
        muted = value
        applySound(audible)
    }

    /** Hidden screens are silent. */
    fun applySound(audible: Boolean) = js("window.trViewer&&trViewer.setMuted(${muted || !audible})")

    fun applySettings() = js("window.trViewer&&trViewer.setSettings(${Settings.forViewer(host.viewerLanguage)})")

    /**
     * Keys of the on-screen row, pressed in order and released in reverse. The row is labelled like the
     * computer's own keyboard, so shortcuts are not translated the way a phone keyboard's are.
     */
    fun press(codes: List<String>) {
        val combo = when (codes.singleOrNull()) { "Lang1" -> "hangul"; "Lang2" -> "hanja"; else -> null }
        if (combo != null) return js("trViewer.combo('$combo')")
        keys.releaseAll()
        js("trViewer.setSettings({keymap:'raw'})")
        val row = HeldKeys { js("trViewer.nativeKey(${it.toJson()})") }
        row.press(codes)
        js("trViewer.setSettings({keymap:'${Settings.keymap}'})")
    }

    /** The network or the app came back: check the connection now. Older viewers have no such call. */
    fun nudge(reason: String) = js("window.trViewer&&trViewer.nudge&&trViewer.nudge('$reason')")

    fun releaseKeys() {
        keys.releaseAll()
        js("window.trViewer&&trViewer.releaseAll()")
    }

    private fun showProblem(value: Problem?) {
        problem = value
        problemView.isVisible = value != null
        if (value != null) {
            problemText.setText(value.text)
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
            is BridgeMessage.State -> {
                state = message.state
                message.state.displayId?.let { displayId = it }
                host.onStateChanged(this)
            }
            null -> Unit
        }
    }

    private inner class Client : WebViewClient() {
        // Runs on a background thread.
        override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? {
            if (useHostAssets) return null
            val path = WebAssets.pathFor(request.method, request.url.toString(), address) ?: return null
            val body = try {
                context.assets.open("web/$path")
            } catch (_: IOException) {
                return null
            }
            val headers = mapOf("Cache-Control" to "no-store", "Content-Security-Policy" to "frame-ancestors 'none'", "X-Content-Type-Options" to "nosniff")
            return WebResourceResponse(WebAssets.mimeType(path), "utf-8", 200, "OK", headers, body)
        }

        override fun onPageFinished(view: WebView, url: String) {
            if (url == "about:blank" || useHostAssets) return
            // The bundled viewer reports its state as soon as it runs. Silence means it cannot run against
            // this computer, whose own copy still can.
            view.postDelayed({
                if (webView === view && state == null && problem == null) {
                    useHostAssets = true
                    view.reload()
                }
            }, VIEWER_START_LIMIT)
        }

        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            val url = request.url.toString()
            if (WebAssets.isViewerPage(url, address)) return false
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

        /** `window.trNative` of DESIGN.md on top of the origin-restricted message port. */
        const val BRIDGE = """(() => {
  const port = window.trAndroid;
  if (!port || window.top !== window) return;
  const post = (op, extra) => port.postMessage(JSON.stringify({ op, ...extra }));
  const waiting = new Map();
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
    settings: SETTINGS,
    clipboardRead: () => ask('clipboardRead'),
    clipboardWrite: (text) => ask('clipboardWrite', { text: String(text) }).then(() => {}),
    state: (state) => post('state', { state }),
    settingsChanged: (s) => post('settings', { keymap: s.keymap, capsHangul: s.capsHangul }),
  };
  let editing = false;
  const report = () => {
    const field = document.activeElement;
    const now = Boolean(field && field.id !== 'softKeyboard' &&
      field.matches('textarea, select, [contenteditable], input:not([type=button], [type=checkbox], [type=radio], [type=range])'));
    if (now !== editing) post('editing', { active: (editing = now) });
  };
  addEventListener('focusin', report, true);
  addEventListener('focusout', () => setTimeout(report), true);
})();"""
    }
}
