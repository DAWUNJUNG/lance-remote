package com.dawunjung.tailremote.android

import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.Signature
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class Ed25519Test {
    private fun hex(text: String) = text.chunked(2).map { it.toInt(16).toByte() }.toByteArray()
    private fun ByteArray.flipped(bit: Int) = copyOf().also { it[bit / 8] = (it[bit / 8].toInt() xor (1 shl bit % 8)).toByte() }

    @Test fun acceptsTheVectorsOfRfc8032() {
        assertTrue(Ed25519.verify(hex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a"), ByteArray(0),
            hex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")))
        assertTrue(Ed25519.verify(hex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c"), hex("72"),
            hex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00")))
    }

    @Test fun agreesWithTheJdk() {
        val order = BigInteger("27742317777372353535851937790883648493") + BigInteger.TWO.pow(252)
        repeat(40) { round ->
            val pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair()
            val key = pair.public.encoded.takeLast(32).toByteArray()
            val message = ByteArray(round * 7) { (it * round).toByte() } + 1
            val signature = Signature.getInstance("Ed25519").run { initSign(pair.private); update(message); sign() }
            assertTrue(Ed25519.verify(key, message, signature))
            assertFalse(Ed25519.verify(key, message.flipped(round % (message.size * 8)), signature))
            assertFalse(Ed25519.verify(key, message, signature.flipped(round * 12)))
            assertFalse(Ed25519.verify(key.flipped(round * 6), message, signature))
            // The same signature written another way.
            val s = BigInteger(1, signature.copyOfRange(32, 64).reversedArray()) + order
            assertFalse(Ed25519.verify(key, message, signature.copyOfRange(0, 32) + ByteArray(32) { s.shiftRight(8 * it).toByte() }))
        }
        assertFalse(Ed25519.verify(ByteArray(31), ByteArray(1), ByteArray(64)))
        assertFalse(Ed25519.verify(ByteArray(32), ByteArray(1), ByteArray(63)))
    }
}
