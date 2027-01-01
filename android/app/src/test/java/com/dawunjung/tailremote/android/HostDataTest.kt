package com.dawunjung.tailremote.android

import java.io.File
import java.io.IOException
import java.security.KeyPairGenerator
import java.security.MessageDigest
import java.security.Signature
import java.util.Base64
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class HostDataTest {
    private val desk = HostAddress("desk.tail0000.ts.net", 7443)

    @Test fun readsStatus() {
        val info = HostInfo.parseStatus("""{"name":"사무실\u202e PC\n","platform":"windows","displays":[{"id":1,"name":"A","primary":true},{"id":"x2","name":"B"},{"name":"no id"},{"id":1}]}""")!!
        assertEquals("사무실 PC", info.name)
        assertEquals(listOf("1", "x2"), info.displays.map { it.id })
        assertTrue(info.displays[0].primary)
        assertNull(HostInfo.parseStatus("""{"name":"router"}"""))
        assertNull(HostInfo.parseStatus("<html>"))
    }

    @Test fun acceptsPeersOfTheSameTailnetOnly() {
        val peers = HostInfo.parsePeers("""[
            {"name":"Mac","dns":"mac.tail0000.ts.net","os":"macOS","url":"https://mac.tail0000.ts.net:7443","available":true},
            {"name":"Self","url":"https://desk.tail0000.ts.net:7443","os":"windows"},
            {"name":"Mac again","url":"https://mac.tail0000.ts.net:7443","os":"macOS"},
            {"name":"Mac","url":"https://mac.tail9999.ts.net:7443","os":"macOS"},
            {"name":"Evil","url":"https://evil.example","os":"macOS"}, {"name":"Bad"}, 5]""", desk)
        assertEquals(listOf(HostInfo.Peer(HostAddress("mac.tail0000.ts.net", 7443), "Mac", "macos", true)), peers)
        assertEquals(emptyList<HostInfo.Peer>(), HostInfo.parsePeers("""{"error":"no"}""", desk))
    }

    @Test fun checksBridgeMessages() {
        assertEquals(BridgeMessage.ClipboardWrite(3, "한글"), BridgeMessage.parse("""{"op":"clipboardWrite","id":3,"text":"한글"}"""))
        assertEquals(BridgeMessage.ClipboardRead(4), BridgeMessage.parse("""{"op":"clipboardRead","id":4}"""))
        assertEquals(Phase.LOCKED, (BridgeMessage.parse("""{"op":"state","state":{"phase":"locked"}}""") as BridgeMessage.State).state.phase)
        assertEquals(BridgeMessage.KeySettings("swap", true), BridgeMessage.parse("""{"op":"settings","keymap":"swap","capsHangul":true}"""))
        assertEquals(BridgeMessage.Modifiers(listOf("ControlLeft", "ShiftLeft")), BridgeMessage.parse("""{"op":"modifiers","codes":["ShiftLeft","ControlLeft","x');alert(1)//",5]}"""))
        val healing = (BridgeMessage.parse("""{"op":"state","state":{"phase":"connecting","healing":true}}""") as BridgeMessage.State).state
        assertTrue(healing.calm)
        assertFalse(healing.copy(healing = false).calm)
        for (bad in listOf(null, """{"op":"settings","keymap":"x');alert(1)//","capsHangul":true}""", "", "[]", """{"op":"exec"}""", """{"op":"state","state":{"phase":"root"}}""", """{"op":"clipboardRead"}""",
            """{"op":"clipboardWrite","id":1,"text":"${"a".repeat(BridgeMessage.MAX_CLIPBOARD + 1)}"}""")) assertNull(BridgeMessage.parse(bad))
    }

    private fun manifest(version: String = "2.7.0", url: String = "https://github.com/DAWUNJUNG/lance-version/releases/download/v2.7.0/LanceRemote-Android-2.7.0.apk", sha: String = "a".repeat(64)) =
        """{"version":"$version","platforms":{"${BuildConfig.UPDATE_ENTRY}":{"version":"$version","urls":["$url"],"sha256":"$sha"}}}"""

    @Test fun offersOnlyNewerReleasesFromThisRepository() {
        assertEquals("2.7.0", Updates.newer(manifest(), "2.6.9")!!.version)
        assertNull(Updates.newer(manifest(), "2.7.0"))
        assertNull(Updates.newer(manifest(), "2.10.0"))
        assertTrue(Updates.isNewer("2.10.0", "2.9.9"))
        assertFalse(Updates.isNewer("1.99.99", "2.0.0"))
        for (url in listOf("https://github.com/other/repo/releases/download/v1/a.apk", "http://github.com/DAWUNJUNG/lance-version/releases/download/v1/a.apk",
            "https://github.com/DAWUNJUNG/lance-version/releases/download/../../x/a.apk", "https://github.com/DAWUNJUNG/lance-version/releases/download/v1/a.exe"))
            assertNull(url, Updates.newer(manifest(url = url), "2.6.0"))
        assertNull(Updates.newer(manifest(sha = "123"), "2.6.0"))
        assertNull(Updates.newer("""{"platforms":{}}""", "2.6.0"))
    }

    @Test fun showsReleaseNotesInThePersonsLanguage() {
        val notes = """{"notes":"# New\n- **Faster**\n  - `x`","notesI18n":{"ko":"- 더 빨라요\u0007"},"platforms":""" + manifest().substringAfter("\"platforms\":")
        assertEquals("New\n• Faster\n  • x", Updates.newer(notes, "2.6.0")!!.notes)
        assertEquals("• 더 빨라요", Updates.newer(notes, "2.6.0", "ko")!!.notes)
        assertEquals("", Updates.newer(manifest(), "2.6.0", "ko")!!.notes)
    }

    @Test fun readsOnlyAManifestSignedWithTheReleaseKey() {
        val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
        val key = Base64.getEncoder().encodeToString(pair.public.encoded.takeLast(32).toByteArray())
        val body = manifest().dropLast(1)
        val signature = Signature.getInstance("Ed25519").run { initSign(pair.private); update(body.toByteArray()); Base64.getEncoder().encodeToString(sign()) }
        val signed = "$body,\"signature\":\"$signature\"}\n"
        assertTrue(Updates.isSigned(signed, key))
        assertEquals("2.7.0", Updates.newer(signed, "2.6.0")!!.version)
        assertFalse(Updates.isSigned(signed.replace("2.7.0", "2.8.0"), key))
        assertFalse(Updates.isSigned(signed, Updates.PUBLIC_KEY))
        assertFalse(Updates.isSigned(manifest(), key))
        // The hosts keep the same key here; the file arrives with their branch.
        val shared = File("../../shared/update_trust.h")
        if (shared.exists()) assertTrue("\"${Updates.PUBLIC_KEY}\"" in shared.readText())
    }

    @Test fun keepsADownloadOnlyWhenItsChecksumMatches() {
        val data = "apk".toByteArray()
        val sha = MessageDigest.getInstance("SHA-256").digest(data).joinToString("") { "%02x".format(it) }
        val file = File.createTempFile("update", ".apk")
        Updates.save(data.inputStream(), file, sha)
        assertEquals("apk", file.readText())
        assertThrows(IOException::class.java) { Updates.save("apX".byteInputStream(), file, sha) }
        assertFalse(file.exists())
        // Cut off on the way.
        assertThrows(IOException::class.java) { Updates.save("ap".byteInputStream(), file, sha) }
        assertFalse(file.exists())
    }

    @Test fun aDevicePathIsNoName() {
        val sent = """[{"id":"\\\\.\\DISPLAY1","name":"\\\\.\\DISPLAY1"},{"id":"2","name":"Virtual Display","isVirtual":true},{"id":"3","name":"DELL U2720Q"}]"""
        val found = HostInfo.parseDisplays(org.json.JSONArray(sent))
        assertEquals(listOf("" to false, "Virtual Display" to true, "DELL U2720Q" to false), found.map { it.name to it.virtual })
    }

    @Test fun thePhoneKnowsItsOwnName() = kotlinx.coroutines.runBlocking {
        assertTrue(Tailscale.isThisPhone("localhost"))
        assertFalse(Tailscale.isThisPhone("192.0.2.1"))
        assertFalse(Tailscale.isThisPhone("nowhere.invalid"))
    }
}
