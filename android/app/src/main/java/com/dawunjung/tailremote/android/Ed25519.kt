package com.dawunjung.tailremote.android

import java.math.BigInteger
import java.math.BigInteger.ONE
import java.math.BigInteger.ZERO
import java.security.MessageDigest

/**
 * Checks Ed25519 signatures (RFC 8032). Android names the algorithm, but up to at least Android 15 only for
 * keys inside its key store, so a public key of ours cannot be used with it.
 * Checking only: it takes no secret, so its timing gives nothing away. Never sign with this.
 */
object Ed25519 {
    private val TWO = 2.toBigInteger() // BigInteger.TWO needs Android 13
    private val P = TWO.pow(255) - 19.toBigInteger()
    private val ORDER = TWO.pow(252) + BigInteger("27742317777372353535851937790883648493")
    private val D = (-121665).toBigInteger() * 121666.toBigInteger().modInverse(P) % P
    private val ROOT = TWO.modPow((P - ONE) / 4.toBigInteger(), P) // of -1

    /** x = [x]/[z], y = [y]/[z], [t] = x·y·z */
    private class Point(val x: BigInteger, val y: BigInteger, val z: BigInteger, val t: BigInteger) {
        operator fun plus(other: Point): Point {
            val a = (y - x) * (other.y - other.x) % P
            val b = (y + x) * (other.y + other.x) % P
            val c = TWO * D * t % P * other.t % P
            val d = TWO * z * other.z % P
            return Point((b - a) * (d - c) % P, (d + c) * (b + a) % P, (d - c) * (d + c) % P, (b - a) * (b + a) % P)
        }

        operator fun times(factor: BigInteger): Point {
            var sum = Point(ZERO, ONE, ONE, ZERO)
            for (bit in factor.bitLength() - 1 downTo 0) {
                sum += sum
                if (factor.testBit(bit)) sum += this
            }
            return sum
        }

        fun negated() = Point(-x, y, z, -t)

        fun encoded(): ByteArray {
            val scale = z.modInverse(P)
            val flat = (y * scale).mod(P)
            val signed = if ((x * scale).mod(P).testBit(0)) flat.setBit(255) else flat
            return ByteArray(32) { signed.shiftRight(8 * it).toByte() }
        }
    }

    private val BASE = decode(Point(ZERO, 4.toBigInteger(), 5.toBigInteger(), ZERO).encoded())!!

    private fun number(littleEndian: ByteArray) = BigInteger(1, littleEndian.reversedArray())

    private fun decode(bytes: ByteArray): Point? {
        val number = number(bytes)
        val y = number.clearBit(255)
        if (y >= P) return null
        val square = (y * y - ONE).mod(P) * (D * y * y + ONE).modInverse(P) % P
        var x = square.modPow((P + 3.toBigInteger()) / 8.toBigInteger(), P)
        if (x * x % P != square) x = x * ROOT % P
        if (x * x % P != square || x == ZERO && number.testBit(255)) return null
        if (x.testBit(0) != number.testBit(255)) x = P - x
        return Point(x, y, ONE, x * y % P)
    }

    fun verify(publicKey: ByteArray, message: ByteArray, signature: ByteArray): Boolean {
        if (publicKey.size != 32 || signature.size != 64) return false
        val key = decode(publicKey) ?: return false
        val r = signature.copyOfRange(0, 32)
        val s = number(signature.copyOfRange(32, 64))
        if (s >= ORDER) return false
        val hash = number(MessageDigest.getInstance("SHA-512").digest(r + publicKey + message)).mod(ORDER)
        return (BASE * s + key.negated() * hash).encoded().contentEquals(r)
    }
}
