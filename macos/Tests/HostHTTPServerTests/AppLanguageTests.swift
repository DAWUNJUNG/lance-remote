import XCTest
@testable import TailRemote

final class AppLanguageTests: XCTestCase {
    @MainActor func testEveryLanguageHasEveryText() throws {
        let english = try XCTUnwrap(AppLanguage.strings["en"])
        XCTAssertEqual(Set(AppLanguage.strings.keys), Set(AppLanguage.names.map(\.code)))
        func placeholders(_ text: String) -> [String] {
            text.matches(of: #/\{\w+\}/#).map { String($0.output) }.sorted()
        }
        for code in ["ko", "ja", "zh-Hans", "zh-Hant"] {
            let table = try XCTUnwrap(AppLanguage.strings[code])
            XCTAssertEqual(Set(table.keys), Set(english.keys), code)
            for (key, text) in table {
                XCTAssertFalse(text.isEmpty, "\(code) \(key)")
                XCTAssertEqual(placeholders(text), placeholders(english[key] ?? ""), "\(code) \(key)")
                if code != "ko" { XCTAssertNil(text.firstMatch(of: #/[가-힣]/#), "\(code) \(key)") }
            }
        }
    }

    func testEnglishStandsInForOtherLanguages() {
        XCTAssertEqual(AppLanguage.resolveSystem(["it-IT"]), "en")
        XCTAssertEqual(AppLanguage.resolveSystem([]), "en")
        XCTAssertEqual(AppLanguage.resolveSystem(["ko-KR", "en-US"]), "ko")
        XCTAssertEqual(AppLanguage.resolveSystem(["zh-Hant-TW"]), "zh-Hant")
        XCTAssertEqual(AppLanguage.resolveSystem(["zh-Hans-CN"]), "zh-Hans")
    }

    func testRemembersTheChosenLanguage() throws {
        let suite = "AppLanguageTests-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        XCTAssertNil(AppLanguage.savedChoice(defaults))
        defaults.set("ja", forKey: "Language")
        XCTAssertEqual(AppLanguage.savedChoice(defaults), "ja")
        defaults.set("xx", forKey: "Language")
        XCTAssertNil(AppLanguage.savedChoice(defaults))
    }
}
