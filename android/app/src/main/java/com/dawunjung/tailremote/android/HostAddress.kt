package com.dawunjung.tailremote.android

import java.net.URI

/**
 * A computer's address, `https://name:port`. Certificates are issued for the full tailnet name,
 * so an IP address can never be opened safely and is refused with its own reason.
 * Only a phone that is controlled is http: see [isPhone].
 */
data class HostAddress(val host: String, val port: Int) {
    val origin: String get() = if (port == 443) "https://$host" else "${if (isPhone) "http" else "https"}://$host:$port"

    /** A phone has no certificate. Tailscale encrypts on the way, and nothing is sent to such a name unless it leads into Tailscale. */
    val isPhone: Boolean get() = port == PHONE_PORT && tailnet != null

    /** What people read and type. */
    val label: String get() = if (port == DEFAULT_PORT) host else "$host:$port"

    /** `tail1234.ts.net` of `desk.tail1234.ts.net`; null outside Tailscale names. */
    val tailnet: String? get() = host.substringAfter('.', "").takeIf { it.endsWith(".ts.net") }

    fun displayUrl(displayId: String?): String = if (displayId == null) "$origin/" else "$origin/display/${encode(displayId)}"

    enum class Problem { EMPTY, IP_ADDRESS, INVALID }

    sealed interface Parsed {
        data class Ok(val address: HostAddress) : Parsed
        data class Failed(val problem: Problem) : Parsed
    }

    companion object {
        const val DEFAULT_PORT = 7443

        /** Phones that can be controlled. They have no certificate: http, inside Tailscale's own encryption. */
        const val PHONE_PORT = 7444
        private val URL_IN_TEXT = Regex("""[a-zA-Z][a-zA-Z0-9+.-]*://\S+""")
        private val LABEL = Regex("""[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?""")
        private val IPV4 = Regex("""\d{1,3}(\.\d{1,3}){3}""")

        /**
         * Typed, pasted or scanned text. [tailnet] completes a short name such as `desk`, because only the
         * full name matches the certificate.
         */
        fun parse(text: String, tailnet: String? = null): Parsed {
            val trimmed = text.trim()
            if (trimmed.isEmpty()) return Parsed.Failed(Problem.EMPTY)
            val candidate = URL_IN_TEXT.find(trimmed)?.value ?: trimmed
            if (candidate.length > 300) return Parsed.Failed(Problem.INVALID)
            // An address typed with http is meant, and opened, as https.
            if ("://" in candidate && candidate.substringBefore("://").lowercase() !in setOf("http", "https")) return Parsed.Failed(Problem.INVALID)
            val uri = runCatching { URI("https://" + candidate.substringAfter("://")) }.getOrNull()
                ?: return Parsed.Failed(Problem.INVALID)
            if (uri.rawUserInfo != null) return Parsed.Failed(Problem.INVALID)
            // URI leaves host null when it holds characters a host name cannot have.
            var host = uri.host?.lowercase()?.trimEnd('.') ?: return Parsed.Failed(Problem.INVALID)
            if (host.startsWith("[") || IPV4.matches(host)) return Parsed.Failed(Problem.IP_ADDRESS)
            if ('.' !in host && host != "localhost" && tailnet != null) host = "$host.$tailnet"
            if (host.length > 253 || !host.split('.').all(LABEL::matches)) return Parsed.Failed(Problem.INVALID)
            val port = when {
                uri.port != -1 -> uri.port
                else -> DEFAULT_PORT
            }
            if (port !in 1..65535) return Parsed.Failed(Problem.INVALID)
            return Parsed.Ok(HostAddress(host, port))
        }

        fun parseOrNull(text: String): HostAddress? = (parse(text) as? Parsed.Ok)?.address

        private fun encode(id: String) = java.net.URLEncoder.encode(id, "UTF-8").replace("+", "%20")
    }
}
