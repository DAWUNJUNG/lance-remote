package com.dawunjung.tailremote.android

/**
 * Korean from a keyboard whose keys arrive one by one, as on a computer: the usual two-set layout. [type] says
 * whether the last character is replaced, and by what.
 */
class Hangul {
    data class Change(val replace: Boolean, val text: String)

    private var lead = -1
    private var vowel = -1
    private var tail = 0

    fun reset() { lead = -1; vowel = -1; tail = 0 }

    /** Null for a key that is no Korean letter. */
    fun type(key: Char, shift: Boolean): Change? {
        val letter = (if (shift) SHIFTED[key] else null) ?: PLAIN[key] ?: return null
        val open = lead >= 0 || vowel >= 0
        val asVowel = VOWELS.indexOf(letter)
        if (asVowel >= 0) {
            if (tail > 0) {
                // The last consonant belongs to the new syllable.
                val split = SPLIT[TAILS[tail]]
                val moved = split?.second ?: TAILS[tail]
                tail = split?.let { TAILS.indexOf(it.first) } ?: 0
                val before = show()
                lead = LEADS.indexOf(moved); vowel = asVowel; tail = 0
                return Change(true, before + show())
            }
            if (vowel >= 0) {
                val joined = JOINED["${VOWELS[vowel]}$letter"]
                if (joined != null) { vowel = VOWELS.indexOf(joined); return Change(true, show()) }
                reset()
                vowel = asVowel
                return Change(false, show())
            }
            vowel = asVowel
            return Change(open, show())
        }
        if (lead >= 0 && vowel >= 0) {
            val added = if (tail == 0) letter else JOINED["${TAILS[tail]}$letter"]
            val at = added?.let(TAILS::indexOf) ?: -1
            if (at > 0) { tail = at; return Change(true, show()) }
        }
        reset()
        lead = LEADS.indexOf(letter)
        return Change(false, show())
    }

    /** Takes one letter back. Null when nothing is being composed, so that a whole character goes. */
    fun back(): Change? {
        when {
            tail > 0 -> tail = SPLIT[TAILS[tail]]?.let { TAILS.indexOf(it.first) } ?: 0
            vowel >= 0 -> vowel = SPLIT[VOWELS[vowel]]?.let { VOWELS.indexOf(it.first) } ?: -1
            lead >= 0 -> lead = -1
            else -> return null
        }
        return Change(true, if (lead < 0 && vowel < 0) "" else show())
    }

    private fun show(): String = when {
        lead >= 0 && vowel >= 0 -> (0xAC00 + (lead * 21 + vowel) * 28 + tail).toChar()
        vowel >= 0 -> VOWELS[vowel]
        else -> LEADS[lead]
    }.toString()

    private companion object {
        const val LEADS = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
        const val VOWELS = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
        const val TAILS = " ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"
        val PLAIN = "qwertyuiopasdfghjklzxcvbnm".zip("ㅂㅈㄷㄱㅅㅛㅕㅑㅐㅔㅁㄴㅇㄹㅎㅗㅓㅏㅣㅋㅌㅊㅍㅠㅜㅡ").toMap()
        val SHIFTED = "qwertop".zip("ㅃㅉㄸㄲㅆㅒㅖ").toMap()
        val SPLIT = mapOf(
            'ㅘ' to ('ㅗ' to 'ㅏ'), 'ㅙ' to ('ㅗ' to 'ㅐ'), 'ㅚ' to ('ㅗ' to 'ㅣ'), 'ㅝ' to ('ㅜ' to 'ㅓ'), 'ㅞ' to ('ㅜ' to 'ㅔ'), 'ㅟ' to ('ㅜ' to 'ㅣ'), 'ㅢ' to ('ㅡ' to 'ㅣ'),
            'ㄳ' to ('ㄱ' to 'ㅅ'), 'ㄵ' to ('ㄴ' to 'ㅈ'), 'ㄶ' to ('ㄴ' to 'ㅎ'), 'ㄺ' to ('ㄹ' to 'ㄱ'), 'ㄻ' to ('ㄹ' to 'ㅁ'), 'ㄼ' to ('ㄹ' to 'ㅂ'),
            'ㄽ' to ('ㄹ' to 'ㅅ'), 'ㄾ' to ('ㄹ' to 'ㅌ'), 'ㄿ' to ('ㄹ' to 'ㅍ'), 'ㅀ' to ('ㄹ' to 'ㅎ'), 'ㅄ' to ('ㅂ' to 'ㅅ'),
        )
        val JOINED = SPLIT.entries.associate { (whole, parts) -> "${parts.first}${parts.second}" to whole }
    }
}
