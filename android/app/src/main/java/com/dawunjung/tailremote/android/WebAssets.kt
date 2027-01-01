package com.dawunjung.tailremote.android

import java.net.URI

/** Which request on a computer's origin is answered from the viewer bundled in the app. */
object WebAssets {
    private val SAFE_PATH = Regex("""[A-Za-z0-9_-][A-Za-z0-9._-]*(/[A-Za-z0-9_-][A-Za-z0-9._-]*)*""")

    /** Path below assets/web, empty for what is not there. Null when somebody else must answer: the computer only for its API. */
    fun pathFor(method: String, url: String, address: HostAddress): String? {
        val uri = runCatching { URI(url) }.getOrNull() ?: return null
        if (!isOrigin(uri, address)) return null
        val path = uri.rawPath.orEmpty().trimStart('/')
        if (path == "api" || path.startsWith("api/")) return null
        if (method != "GET") return ""
        if (path.isEmpty() || path == "index.html" || isDisplay(path)) return "index.html"
        return path.takeIf(SAFE_PATH::matches).orEmpty()
    }

    /** Whether a path names a plain file of the viewer. */
    fun isSafe(path: String) = SAFE_PATH.matches(path)

    /** Only the viewer's own pages may load in a session; everything else opens outside. */
    fun isViewerPage(url: String, address: HostAddress): Boolean {
        val uri = runCatching { URI(url) }.getOrNull() ?: return false
        val path = uri.rawPath.orEmpty().trimStart('/')
        return isOrigin(uri, address) && (path.isEmpty() || path == "index.html" || isDisplay(path))
    }

    fun isOrigin(url: String, address: HostAddress): Boolean =
        runCatching { URI(url) }.getOrNull()?.let { isOrigin(it, address) } ?: false

    private fun isOrigin(uri: URI, address: HostAddress): Boolean =
        uri.scheme.equals(address.origin.substringBefore(':'), ignoreCase = true) && uri.rawUserInfo == null &&
            uri.host.equals(address.host, ignoreCase = true) && (if (uri.port == -1) 443 else uri.port) == address.port

    private fun isDisplay(path: String) = path.startsWith("display/") && path.count { it == '/' } == 1

    fun mimeType(path: String): String = when (path.substringAfterLast('.')) {
        "html" -> "text/html"
        "js" -> "text/javascript"
        "css" -> "text/css"
        "json" -> "application/json"
        "webmanifest" -> "application/manifest+json"
        "svg" -> "image/svg+xml"
        "png" -> "image/png"
        "woff2" -> "font/woff2"
        else -> "application/octet-stream"
    }
}
