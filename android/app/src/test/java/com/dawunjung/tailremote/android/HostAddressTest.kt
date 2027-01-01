package com.dawunjung.tailremote.android

import com.dawunjung.tailremote.android.HostAddress.Parsed
import com.dawunjung.tailremote.android.HostAddress.Problem
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.assertFalse
import org.junit.Test

class HostAddressTest {
    private fun ok(text: String, tailnet: String? = null) = (HostAddress.parse(text, tailnet) as Parsed.Ok).address
    private fun problem(text: String) = (HostAddress.parse(text) as Parsed.Failed).problem

    @Test fun acceptsWhatPeopleTypePasteAndScan() {
        val desk = HostAddress("desk.tail0000.ts.net", 7443)
        for (text in listOf(
            "desk.tail0000.ts.net", " Desk.Tail0000.TS.net. ", "desk.tail0000.ts.net:7443", "https://desk.tail0000.ts.net:7443/",
            "https://desk.tail0000.ts.net:7443/display/2?x=1", "여기로 접속하세요 https://desk.tail0000.ts.net:7443 입니다",
        )) assertEquals(text, desk, ok(text))
        assertEquals(8443, ok("desk.tail0000.ts.net:8443").port)
        assertEquals(desk, ok("desk", "tail0000.ts.net"))
    }

    @Test fun httpAndShortNamesAreCompleted() {
        assertEquals("https://desk.tail0000.ts.net:7443", HostAddress.parseOrNull("http://desk.tail0000.ts.net:7443")!!.origin)
        val tailnet = Tailscale.tailnetOf("example.com,Tail0000.ts.net.")
        assertEquals("https://office-pc.tail0000.ts.net:7443", (HostAddress.parse("HTTP://office-pc", tailnet) as HostAddress.Parsed.Ok).address.origin)
        assertNull(Tailscale.tailnetOf("example.com"))
        assertNull(Tailscale.tailnetOf(null))
    }

    @Test fun onlyAPhoneOfATailnetIsPlainHttp() {
        val phone = ok("http://phone.tail0000.ts.net:7444/T/0123456789abcdef0123456789abcdef")
        assertEquals("http://phone.tail0000.ts.net:7444", phone.origin)
        assertEquals("index.html", WebAssets.pathFor("GET", "${phone.origin}/", phone))
        assertFalse(WebAssets.isOrigin("https://phone.tail0000.ts.net:7444/", phone))
        for (other in listOf("http://phone.tail0000.ts.net:7443", "http://phone.tail0000.ts.net", "http://phone.example.com:7444", "http://localhost:7444"))
            assertTrue(other, ok(other).origin.startsWith("https://"))
    }

    @Test fun refusesWhatCannotBeOpenedSafely() {
        assertEquals(Problem.EMPTY, problem("  "))
        assertEquals(Problem.INVALID, problem("javascript://alert"))
        assertEquals(Problem.INVALID, problem("ftp://desk.tail0000.ts.net"))
        assertEquals(Problem.IP_ADDRESS, problem("192.0.2.4:7443"))
        assertEquals(Problem.IP_ADDRESS, problem("https://[2001:db8::1]:7443"))
        for (text in listOf("https://user@desk.ts.net", "desk ts net", "desk_1.ts.net", "-desk.ts.net", "desk..ts.net", "desk.ts.net:0", "desk.ts.net:99999", "a".repeat(64) + ".ts.net"))
            assertEquals(text, Problem.INVALID, problem(text))
    }

    @Test fun buildsUrls() {
        val desk = HostAddress("desk.tail0000.ts.net", 7443)
        assertEquals("https://desk.tail0000.ts.net:7443/display/a%2Fb%20c", desk.displayUrl("a/b c"))
        assertEquals("https://desk.tail0000.ts.net:7443/", desk.displayUrl(null))
        assertEquals("tail0000.ts.net", desk.tailnet)
        assertNull(HostAddress("localhost", 7443).tailnet)
        assertNull(HostAddress("desk.example.com", 7443).tailnet)
    }

    @Test fun answersOnlyTheViewersFilesFromTheApp() {
        val desk = HostAddress("desk.tail0000.ts.net", 7443)
        val base = desk.origin
        fun path(url: String, method: String = "GET") = WebAssets.pathFor(method, url, desk)
        assertEquals("index.html", path("$base/"))
        assertEquals("index.html", path("$base/display/1"))
        assertEquals("app.js", path("$base/app.js?v=3"))
        assertEquals("i18n/ko.js", path("$base/i18n/ko.js"))
        for (url in listOf("$base/api/status", "$base/api",
            "https://desk.tail0000.ts.net/app.js", "https://evil.example/app.js", "http://desk.tail0000.ts.net:7443/app.js"))
            assertNull(url, path(url))
        for (url in listOf("$base/../x", "$base/i18n/%2e%2e/x", "$base/.git/config", "$base/%61pi/status", "$base/apix/../.x")) assertEquals(url, "", path(url))
        assertEquals("", path("$base/app.js", "POST"))
        assertNull(path("$base/api/offer", "POST"))
    }

    @Test fun keepsNavigationOnTheViewer() {
        val desk = HostAddress("desk.tail0000.ts.net", 7443)
        assertTrue(WebAssets.isViewerPage("${desk.origin}/display/2", desk))
        for (url in listOf("${desk.origin}/api/files/download?token=1", "${desk.origin}/other", "https://desk.tail0000.ts.net:7443.evil.example/",
            "https://desk.tail0000.ts.net:7443@evil.example/", "javascript:alert(1)", "intent://x"))
            assertFalse(url, WebAssets.isViewerPage(url, desk))
    }
}
