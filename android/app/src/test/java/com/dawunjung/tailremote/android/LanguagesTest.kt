package com.dawunjung.tailremote.android

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Test
import org.w3c.dom.Element

class LanguagesTest {
    private val folders = mapOf("en" to "values", "ko" to "values-ko", "ja" to "values-ja", "zh-Hans" to "values-b+zh+Hans", "zh-Hant" to "values-b+zh+Hant")
    private val languages = folders.mapValues { (_, folder) -> children(parse("$folder/strings.xml")).associateBy { it.getAttribute("name") } }

    private fun parse(file: String) = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$file")).documentElement
    private fun children(parent: Element) = (0 until parent.childNodes.length).mapNotNull { parent.childNodes.item(it) as? Element }
    private fun texts(code: String) = languages.getValue(code).mapValues { it.value.textContent.trim() }
    private fun with(code: String, letters: Regex) = texts(code).filterValues(letters::containsMatchIn).keys

    @Test fun everyLanguageHasEveryText() {
        fun shape(text: Element) = when (text.tagName) {
            "string-array" -> children(text).size.toString()
            "plurals" -> children(text).last().let { it.getAttribute("quantity") + PLACEHOLDER.findAll(it.textContent).map(MatchResult::value).sorted().toList() }
            else -> PLACEHOLDER.findAll(text.textContent).map(MatchResult::value).sorted().toList().toString()
        }
        val english = languages.getValue("en").mapValues { shape(it.value) }
        for ((code, all) in languages) {
            assertEquals(code, english, all.mapValues { shape(it.value) })
            assertEquals(code, code, texts(code)["language_code"])
            assertEquals("$code: an empty text", emptySet<String>(), texts(code).filterValues(String::isEmpty).keys)
        }
    }

    @Test fun offersTheSameLanguagesEverywhere() {
        val offered = folders.keys.toList()
        assertEquals(offered, SettingsActivity.LANGUAGES.map { it.first })
        assertEquals(offered, children(parse("xml/locales_config.xml")).map { it.getAttribute("android:name") })
    }

    @Test fun everyTextIsInItsOwnLanguage() {
        val same = setOf("app_name", "language_code", "row_subtitle")
        assertEquals(same, languages.getValue("ko").keys - with("ko", HANGUL))
        for (code in listOf("ja", "zh-Hans", "zh-Hant")) assertEquals(code, same, languages.getValue(code).keys - with(code, Regex("[\\p{IsHan}\\p{IsHiragana}\\p{IsKatakana}]")))
        assertEquals("English", emptySet<String>(), with("en", Regex("[\\p{IsHan}\\p{IsHangul}\\p{IsHiragana}\\p{IsKatakana}]")))
        for (code in folders.keys - "ko") assertEquals("Korean letters in $code", emptySet<String>(), with(code, HANGUL))
        for (code in listOf("zh-Hans", "zh-Hant")) assertEquals("Japanese letters in $code", emptySet<String>(), with(code, Regex("[\\p{IsHiragana}\\p{IsKatakana}]")))
        // Letters these texts use that only one of the two ways to write Chinese has.
        assertEquals("traditional", emptySet<String>(), with("zh-Hans", Regex("[腦連線遠開關設請檢顯視這畫鍵裝螢儲網檔應裡個對會還]")))
        assertEquals("simplified", emptySet<String>(), with("zh-Hant", Regex("[脑连线远开关设请检显视这画键装荧储网档应里个对会还]")))
    }

    @Test fun koreanWordsAreOurs() {
        val foreign = Regex("니다|십시오|하세요|활성화|액세스|인터페이스|데스크톱|디스플레이|호스트|접속(?! 코드)|\\(으\\)로|을\\(를\\)|이\\(가\\)")
        assertEquals(emptySet<String>(), with("ko", foreign))
    }

    private companion object {
        val PLACEHOLDER = Regex("%(\\d+\\$)?[ds]")
        val HANGUL = Regex("\\p{IsHangul}")
    }
}
