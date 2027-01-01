import Foundation

@MainActor
final class AppLanguage {
    static let shared = AppLanguage()
    static let didChangeNotification = Notification.Name("TailRemoteAppLanguageDidChange")

    var overrideCode: String? {
        didSet {
            guard overrideCode != oldValue else { return }
            NotificationCenter.default.post(name: Self.didChangeNotification, object: nil)
        }
    }

    /// Every language by its own name, in the order of the menu.
    nonisolated static let names: [(code: String, name: String)] = [
        ("en", "English"), ("ko", "한국어"), ("ja", "日本語"), ("zh-Hans", "简体中文"), ("zh-Hant", "繁體中文"),
        ("de", "Deutsch"), ("fr", "Français"), ("es", "Español"), ("pt", "Português"),
    ]

    private init() {
        overrideCode = Self.savedChoice()
    }

    nonisolated static func savedChoice(_ defaults: UserDefaults = .standard) -> String? {
        defaults.string(forKey: "Language").flatMap { saved in names.first { $0.code == saved }?.code }
    }

    /// nil follows macOS, and English stands in for a language we do not have.
    func choose(_ code: String?) {
        UserDefaults.standard.set(code, forKey: "Language")
        overrideCode = code
    }

    nonisolated static func resolveSystem(_ preferredLanguages: [String] = Locale.preferredLanguages) -> String {
        for raw in preferredLanguages {
            if let matched = matchSupported(raw) {
                return matched
            }
        }
        return "en"
    }

    nonisolated static func matchSupported(_ raw: String) -> String? {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        let lower = trimmed.lowercased()
        if lower.hasPrefix("zh") {
            if lower.contains("hant") || lower.contains("-tw") || lower.contains("_tw")
                || lower.contains("-hk") || lower.contains("_hk")
                || lower.contains("-mo") || lower.contains("_mo") {
                return "zh-Hant"
            }
            return "zh-Hans"
        }
        let base = lower.replacingOccurrences(of: "_", with: "-").split(separator: "-").first.map(String.init) ?? lower
        switch base {
        case "en", "ja", "ko", "de", "fr", "es", "pt":
            return base
        default:
            return nil
        }
    }

    var resolvedCode: String {
        overrideCode ?? Self.resolveSystem()
    }

    func t(_ key: String, _ args: [String: String] = [:]) -> String {
        let code = resolvedCode
        let raw = Self.strings[code]?[key] ?? Self.strings["en"]?[key] ?? key
        guard !args.isEmpty else { return raw }
        var out = raw
        for (k, v) in args {
            out = out.replacingOccurrences(of: "{\(k)}", with: v)
        }
        return out
    }

    func relativeTime(from date: Date, now: Date = Date()) -> String {
        let elapsed = max(0, Int(now.timeIntervalSince(date)))
        if elapsed < 60 { return t("time.justNow") }
        if elapsed < 3600 { return t("time.minAgo", ["n": "\(elapsed / 60)"]) }
        if elapsed < 86400 { return t("time.hourAgo", ["n": "\(elapsed / 3600)"]) }
        return t("time.dayAgo", ["n": "\(elapsed / 86400)"])
    }

    /// macOS 15 renamed the permission.
    var screenPermissionName: String {
        if #available(macOS 15, *) { return t("perm.screenAudioName") }
        return t("perm.screenName")
    }

    /// The API and the CLI keep the English errors, so the screens look up the text for the ones a person can fix.
    nonisolated static func hostErrorKey(_ error: String) -> String? {
        switch error {
        case TSAccess.portConflict: return "host.portConflict"
        case TSAccess.AccessError.notInstalled.errorDescription: return "tailscale.notInstalled"
        case TSAccess.AccessError.tunRequired.errorDescription: return "tailscale.tunRequired"
        case TSAccess.AccessError.reconnecting.errorDescription: return "tailscale.reconnecting"
        case "Connect to Tailscale.", "Connect Tailscale to continue.": return "tailscale.connect"
        default: return error.contains("login.tailscale.com/admin/dns") ? "tailscale.httpsRequired" : nil
        }
    }

    func hostError(_ error: String) -> String {
        t(Self.hostErrorKey(error) ?? "ai.tailscaleFailed", ["port": "\(TSAccess.localPort)"])
    }

    static func t(_ key: String, _ args: [String: String] = [:]) -> String {
        shared.t(key, args)
    }
}
