package com.dawunjung.tailremote.android

import java.io.File
import javax.xml.parsers.DocumentBuilderFactory
import org.junit.Assert.assertEquals
import org.junit.Test
import org.w3c.dom.Element

class KoreanTest {
    /** Every text by name; the entries of an array or a plural are joined, their number differs by language. */
    private fun texts(folder: String): Map<String, String> {
        val root = DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(File("src/main/res/$folder/strings.xml")).documentElement
        return (0 until root.childNodes.length).mapNotNull { root.childNodes.item(it) as? Element }.associate { it.getAttribute("name") to it.textContent.trim() }
    }

    @Test fun everyTextIsKorean() {
        val korean = texts("values")
        assertEquals(texts("values-en").keys, korean.keys)
        assertEquals("only names and patterns go without Korean", setOf("app_name", "row_subtitle"),
            korean.filterValues { text -> text.none { it in '가'..'힣' } }.keys)
    }

    @Test fun wordsAreOurs() {
        val foreign = Regex("니다|십시오|하세요|활성화|액세스|인터페이스|데스크톱|디스플레이|호스트|접속(?! 코드)|\\(으\\)로|을\\(를\\)|이\\(가\\)")
        assertEquals(emptyMap<String, String>(), texts("values").filterValues { foreign.containsMatchIn(it) })
    }
}
