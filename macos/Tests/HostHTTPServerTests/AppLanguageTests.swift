import AppKit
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

    @MainActor func testHostErrorsAreTranslatedForEveryLanguage() throws {
        let errors = [
            TSAccess.portConflict, "Connect to Tailscale.", "Connect Tailscale to continue.",
            TSAccess.AccessError.reconnecting.localizedDescription, TSAccess.AccessError.reconnectingUnconfigured.localizedDescription,
            TSAccess.AccessError.notInstalled.localizedDescription, TSAccess.AccessError.tunRequired.localizedDescription,
            "Enable MagicDNS and HTTPS Certificates in your Tailscale Admin Console (https://login.tailscale.com/admin/dns).",
        ]
        for error in errors {
            let key = try XCTUnwrap(AppLanguage.hostErrorKey(error), error)
            for code in ["ko", "ja", "zh-Hans", "zh-Hant"] { XCTAssertNotNil(AppLanguage.strings[code]?[key], "\(code) \(key)") }
        }
        for key in ["perm.screenAudioName", "tailscale.connect", "tailscale.reconnecting", "tailscale.open", "host.portConflict"] {
            for (code, _) in AppLanguage.names { XCTAssertNotNil(AppLanguage.strings[code]?[key], "\(code) \(key)") }
        }
        XCTAssertNil(AppLanguage.hostErrorKey("Unexpected Tailscale status output."))

        let lang = AppLanguage.shared
        let saved = lang.overrideCode
        defer { lang.overrideCode = saved }
        lang.overrideCode = "ko"
        XCTAssertEqual(lang.hostError("Connect to Tailscale."), "Tailscale에 먼저 연결해 주세요.")
        XCTAssertTrue(lang.hostError(TSAccess.portConflict).contains("\(TSAccess.localPort)번 포트"))
        XCTAssertEqual(lang.hostError("Unexpected Tailscale status output."), lang.t("ai.tailscaleFailed"))
    }

    @MainActor func testMenuAndIconShowConnectedDevicesWithoutTailscale() {
        XCTAssertEqual(AppDelegate.menuStatus(connections: 2, online: false), AppLanguage.t("menu.connected", ["count": "2"]))
        XCTAssertEqual(AppDelegate.menuStatus(connections: 0, online: true), AppLanguage.t("menu.connected", ["count": "0"]))
        XCTAssertEqual(AppDelegate.menuStatus(connections: 0, online: false), AppLanguage.t("menu.local"))

        let button = NSButton()
        AppDelegate.show(connections: 1, on: button)
        XCTAssertEqual(button.title, " 1")
        XCTAssertEqual(button.imagePosition, .imageLeft)
        XCTAssertEqual(button.toolTip, AppLanguage.t("menu.connected", ["count": "1"]))
        XCTAssertEqual(button.accessibilityLabel(), button.toolTip)
        AppDelegate.show(connections: 0, on: button)
        XCTAssertEqual(button.title, "")
        XCTAssertEqual(button.toolTip, "Lance Remote")
    }

    @MainActor func testOpenTailscaleButtonOnlyWhereItHelps() {
        _ = NSApplication.shared
        let model = HubViewModel(host: HostController(), onSyncTailnet: { $0() }, onOpenPeer: { _ in },
                                 onPeersUpdated: { _ in }, readRecent: { [:] })
        let card = TailscaleShareCard()
        func offersTailscale(_ error: String?, app: URL?) -> Bool {
            model.networkError = error
            card.tailscaleAppURL = { app }
            card.update(state: model.makeState(), lang: .shared)
            func visible(_ view: NSView) -> Bool {
                !view.isHidden && ((view as? NSTextField)?.stringValue == AppLanguage.t("tailscale.open") || view.subviews.contains(where: visible))
            }
            return visible(card.view)
        }
        let app = URL(fileURLWithPath: "/Applications/Tailscale.app")
        XCTAssertTrue(offersTailscale("Connect to Tailscale.", app: app))
        XCTAssertFalse(offersTailscale("Connect to Tailscale.", app: nil))
        XCTAssertFalse(offersTailscale(TSAccess.AccessError.notInstalled.errorDescription, app: app))
        XCTAssertFalse(offersTailscale(nil, app: app))
    }

    @MainActor func testALongSentenceOnTheShareCardIsNotCutOff() {
        _ = NSApplication.shared
        let label = InlineLinkLabel(size: 12.5)
        label.widthAnchor.constraint(equalToConstant: 260).isActive = true
        func height(_ text: String) -> CGFloat {
            label.setPlainText(text, color: .labelColor)
            label.layoutSubtreeIfNeeded()
            return label.fittingSize.height
        }
        let oneLine = height("OK")
        for code in AppLanguage.names.map(\.0) {
            let text = AppLanguage.strings[code]?["host.portConflict"] ?? ""
            let width = (text as NSString).size(withAttributes: [.font: NSFont.systemFont(ofSize: 12.5)]).width
            if width > 260 { XCTAssertGreaterThan(height(text), oneLine * 1.5, code) }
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
