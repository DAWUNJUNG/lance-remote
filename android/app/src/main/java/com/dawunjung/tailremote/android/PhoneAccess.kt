package com.dawunjung.tailremote.android

import java.net.InetAddress
import java.security.MessageDigest
import java.security.SecureRandom

/** Who may talk to this phone: devices of the tailnet, and of those only the ones that know the access code. */
class PhoneAccess(private val code: () -> String, private val now: () -> Long = System::currentTimeMillis) {
    enum class Answer { YES, NO, WAIT }

    private class Guesses(var since: Long, var count: Int, var last: String)

    private val guesses = HashMap<String, Guesses>()

    fun fits(given: String) = MessageDigest.isEqual(given.toByteArray(), code().toByteArray())

    /**
     * [given] comes from [address]. Five different wrong codes, and every further wrong one has to wait for a minute.
     * The right one never waits, or any page open in the viewer's browser could lock the viewer out.
     */
    @Synchronized fun check(address: String, given: String): Answer {
        if (fits(given)) return Answer.YES
        val time = now()
        guesses.values.removeAll { time - it.since >= WINDOW }
        val made = guesses[address]
        if (made != null && made.count >= LIMIT) return Answer.WAIT
        // A page with an old cookie asks many times over; that is one guess.
        if (made == null) guesses[address] = Guesses(time, 1, given)
        else if (made.last != given) { made.count++; made.last = given }
        return Answer.NO
    }

    companion object {
        private const val LIMIT = 5
        private const val WINDOW = 60_000L

        /** 128 random bits, in the form the viewer's sign-in accepts when it is pasted. */
        fun newCode(random: SecureRandom = SecureRandom()): String = ByteArray(16).also(random::nextBytes).joinToString("") { "%02x".format(it) }

        /** [door] lets in the small network around one more address, for test builds only. */
        fun mayTalk(address: InetAddress, door: String): Boolean =
            Tailscale.isTailscale(address) || (door.isNotEmpty() && address.hostAddress.orEmpty().substringBeforeLast('.') == door.substringBeforeLast('.'))
    }
}
