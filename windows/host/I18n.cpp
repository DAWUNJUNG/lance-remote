#include "I18n.h"
#include "../../shared/texts.h"
#ifdef _WIN32
#ifndef NOMINMAX
#define NOMINMAX
#endif
#include <windows.h>
#endif
#include <algorithm>
#include <array>
#include <atomic>
#include <cctype>
#include <cstdint>
#include <cstring>

namespace tv::i18n {
namespace {

constexpr int kLangCount = 9;
constexpr size_t kKeyCount = static_cast<size_t>(Key::Count);
constexpr size_t kLocalizedCount = static_cast<size_t>(Key::DirectStatusNoInterface);

constexpr std::array<const char*, kLangCount> kLangCodes = {
    "en", "zh-Hans", "zh-Hant", "ja", "ko", "de", "fr", "es", "pt"
};

int langIndex(std::string_view code) {
    for (int i = 0; i < kLangCount; ++i) {
        if (code == kLangCodes[i]) return i;
    }
    return 0;
}

std::string toLowerAscii(std::string_view s) {
    std::string out;
    out.reserve(s.size());
    for (unsigned char c : s) out.push_back(static_cast<char>(std::tolower(c)));
    return out;
}

const char* matchLangTag(std::string_view lower, bool includeUnderscore) {
    if (lower.starts_with("zh-hant") || lower.starts_with("zh-tw") ||
        lower.starts_with("zh-hk") || lower.starts_with("zh-mo") ||
        (includeUnderscore && (lower.starts_with("zh_hant") || lower.starts_with("zh_tw") || lower.starts_with("zh_hk"))))
        return "zh-Hant";
    if (lower.starts_with("zh")) return "zh-Hans";
    if (lower.starts_with("ja")) return "ja";
    if (lower.starts_with("ko")) return "ko";
    if (lower.starts_with("de")) return "de";
    if (lower.starts_with("fr")) return "fr";
    if (lower.starts_with("es")) return "es";
    if (lower.starts_with("pt")) return "pt";
    if (lower.starts_with("en")) return "en";
    return nullptr;
}

constexpr char kEnBlob[] =
    "Lance Remote\0"
    "Show Window\0"
    "Update Available (v{version})…\0"
    "Quit\0"
    "Hide This Icon (Remote Access Stays On)\0"
    "To stop: turn off “Remote unlock” in the window, then choose Quit\0"
    "Starting…\0"
    "Offline\0"
    "No display\0"
    "Ready\0"
    "{n} connected\0"
    "Share This PC\0"
    "This PC\0"
    "Starting the Windows host…\0"
    "Waiting for the Windows host…\0"
    "Scan with your phone, or copy the link\0"
    "Connecting to Tailscale…\0"
    "Connect or enable a display to share this PC.\0"
    "Copy Link\0"
    "Copied\0"
    "Direct Network\0"
    "Also allow Wi-Fi, EasyTier, NetBird, or WireGuard\0"
    "All interfaces active · choose an address to share\0"
    "Turned off: the previous TailRemote had it on\0"
    "Click to change port\0"
    "Direct Network Port\0"
    "1024–65535 (excluding 7443 and 17581)\0"
    "Apply\0"
    "Reset share link and passcode\0"
    "Port must be between 1024 and 65535 (excluding 7443 and 17581).\0"
    "My Devices\0"
    "Looking for devices…\0"
    "No other devices yet. Open Lance Remote on another computer.\0"
    "Online\0"
    "Last seen online\0"
    "Connect\0"
    "Connected\0"
    "Controlling this PC\0"
    "Show\0"
    "Connect to {name}, online\0"
    "Connect to {name}, last seen online\0"
    "Remote unlock\0"
    "Allow streaming and unlocking the Windows lock screen and UAC prompts\0"
    "Launch at login\0"
    "Follow System\0"
    "Check for Updates…\0"
    "Update Available\0"
    "You're Up to Date\0"
    "Lance Remote {version} is currently the latest version.\0"
    "Downloading update…\0"
    "Verifying update…\0"
    "Installing update…\0" "Update Now\0" "Later\0"
    "Update automatically when nobody is connected\0"
    "Version {version} could not be installed. The previous version is running.\0"
    "Add Virtual Display\0"
    "Remove Virtual Display\0"
    "Install Virtual Display\0"
    "Install the free virtual display component to create a screen matched to your remote device.\0"
    "Install\0"
    "Cancel\0"
    "Downloading Virtual Display Driver…\0"
    "Verifying download…\0"
    "Installing driver (approve UAC prompt)…\0"
    "Fast, private remote desktop for Windows\0"
    "Allow remote unlock & UAC control (Recommended)\0"
    "Create desktop shortcut\0"
    "Change…\0"
    "Privacy & Terms\0"
    "Install\0"
    "Installing Lance Remote…\0"
    "Lance Remote is installed\0"
    "Open Lance Remote\0"
    "Uninstall Lance Remote\0"
    "Remove Lance Remote, its background service, and firewall rule from this PC.\0"
    "Uninstall\0"
    "Removing Lance Remote…\0"
    "Lance Remote has been removed.\0"
    "Close\0"
    "Enable HTTPS Certificates in Tailscale Admin\0"
    "Open Console\0"
    "Get Tailscale\0"
    "Tailscale isn’t installed.\0"
    "Copy for AI\0"
    "Copied · Paste to AI\0"
    "Offline\0"
    "Wake\0"
    "Waking up…\0"
    "No LAN relay\0"
    "Wake failed\0"
    "just now\0"
    "{n}m ago\0"
    "{n}h ago\0"
    "{n}d ago\0"
    "For Remote unlock, install Lance Remote in a protected system folder with the official installer.\0"
    "Remote unlock is off for this folder. To use Remote unlock, choose a protected system folder such as Program Files.\0"
    "A new device wants to control this PC. Allow it only if it is yours and shows the same number.\0"
    "Allow\0"
    "Don’t allow\0"
    "Enabled, but no active network connection was found.\0"
    "Could not load devices. Press F5 to try again.\0"
    "The clipboard is busy. Please try again.\0"
    "Could not open the default browser.\0"
    "Could not update launch at login. Check the host and try again.\0"
    "Could not enable Remote unlock. Approve the administrator prompt and try again.\0"
    "Could not disable Remote unlock. Approve the administrator prompt and try again.\0"
    "Update Check Failed\0"
    "Could not check for updates: {error}\0"
    "Virtual Display Error\0"
    "Could not set up virtual display: {error}\0"
    "Direct network couldn’t start on this port.\0"
    "Tailscale connection hit an unexpected issue.\0"
    "Language\0";

#include "I18nLocales.inc"

struct LocaleBlob {
    const char* data;
    uint16_t size;
    uint16_t count;
};

constexpr std::array<LocaleBlob, kLangCount> kBlobs = {{
    {kEnBlob, static_cast<uint16_t>(sizeof(kEnBlob) - 1), static_cast<uint16_t>(kKeyCount)},
    {kZhHansBlob, static_cast<uint16_t>(sizeof(kZhHansBlob) - 1), static_cast<uint16_t>(kKeyCount)},
    {kZhHantBlob, static_cast<uint16_t>(sizeof(kZhHantBlob) - 1), static_cast<uint16_t>(kKeyCount)},
    {kJaBlob, static_cast<uint16_t>(sizeof(kJaBlob) - 1), static_cast<uint16_t>(kKeyCount)},
    {kKoBlob, static_cast<uint16_t>(sizeof(kKoBlob) - 1), static_cast<uint16_t>(kKeyCount)},
    {kDeBlob, static_cast<uint16_t>(sizeof(kDeBlob) - 1), static_cast<uint16_t>(kLocalizedCount)},
    {kFrBlob, static_cast<uint16_t>(sizeof(kFrBlob) - 1), static_cast<uint16_t>(kLocalizedCount)},
    {kEsBlob, static_cast<uint16_t>(sizeof(kEsBlob) - 1), static_cast<uint16_t>(kLocalizedCount)},
    {kPtBlob, static_cast<uint16_t>(sizeof(kPtBlob) - 1), static_cast<uint16_t>(kLocalizedCount)},
}};

// The {placeholders} of an English text and of its translation, whatever their order.
constexpr bool samePlaceholders(std::string_view en, std::string_view to) {
    int open = 0;
    for (char c : to) open += c == '{';
    for (size_t at = 0; (at = en.find('{', at)) != std::string_view::npos; ++at, --open)
        if (to.find(en.substr(at, en.find('}', at) + 1 - at)) == std::string_view::npos) return false;
    return open == 0;
}

// U+AC00..U+D7A3 in UTF-8
constexpr bool hasHangul(std::string_view s) {
    for (size_t i = 0; i + 1 < s.size(); ++i) {
        const auto a = static_cast<unsigned char>(s[i]), b = static_cast<unsigned char>(s[i + 1]);
        if ((a == 0xEA && b >= 0xB0) || a == 0xEB || a == 0xEC || (a == 0xED && b < 0x9F)) return true;
    }
    return false;
}

constexpr bool validateAllBlobs() {
    for (int i = 0; i < kLangCount; ++i) {
        const auto& b = kBlobs[i];
        const char* en = kEnBlob;
        size_t count = 0;
        size_t pos = 0;
        while (pos < b.size) {
            const size_t start = pos;
            while (pos < b.size && b.data[pos] != '\0') ++pos;
            if (pos >= b.size || pos == start) return false;
            const std::string_view english(en), text(b.data + start, pos - start);
            if (!samePlaceholders(english, text) || (hasHangul(text) && std::string_view(kLangCodes[i]) != "ko")) return false;
            en += english.size() + 1;
            ++count;
            ++pos;
        }
        if (count != b.count) return false;
    }
    return true;
}
static_assert(validateAllBlobs(), "Locale string blob mismatch");

std::string_view lookupBlob(const LocaleBlob& blob, size_t index) {
    if (index >= blob.count) return {};
    const char* p = blob.data;
    const char* end = blob.data + blob.size;
    for (size_t i = 0; i < index; ++i) {
        const void* nul = std::memchr(p, '\0', static_cast<size_t>(end - p));
        if (!nul) return {};
        p = static_cast<const char*>(nul) + 1;
    }
    const void* nul = std::memchr(p, '\0', static_cast<size_t>(end - p));
    if (!nul) return {};
    return std::string_view(p, static_cast<size_t>(static_cast<const char*>(nul) - p));
}

} // namespace

const std::vector<LanguageOption>& allOptions() {
    static const std::vector<LanguageOption> opts = {
        {"system",  L"Follow System"},
        {"en",      L"English"},
        {"zh-Hans", L"简体中文"},
        {"zh-Hant", L"繁體中文"},
        {"ja",      L"日本語"},
        {"ko",      L"한국어"},
        {"de",      L"Deutsch"},
        {"fr",      L"Français"},
        {"es",      L"Español"},
        {"pt",      L"Português"},
    };
    return opts;
}

bool isSupportedLanguage(std::string_view code) {
    for (const char* c : kLangCodes) {
        if (code == c) return true;
    }
    return false;
}

std::string normalizePreference(std::string_view pref) {
    if (pref == "system" || pref.empty()) return "system";
    if (isSupportedLanguage(pref)) return std::string(pref);
    std::string lower = toLowerAscii(pref);
    if (lower == "system") return "system";
    if (const char* matched = matchLangTag(lower, true)) return matched;
    return "system";
}

std::string detectSystemLanguage() {
#ifdef _WIN32
    wchar_t buf[LOCALE_NAME_MAX_LENGTH]{};
    LANGID langId = GetUserDefaultUILanguage();
    if (LCIDToLocaleName(MAKELCID(langId, SORT_DEFAULT), buf, LOCALE_NAME_MAX_LENGTH, 0) > 0) {
        if (const char* matched = matchLangTag(toLowerAscii(toUtf8(buf)), false)) return matched;
    }
    if (GetUserDefaultLocaleName(buf, LOCALE_NAME_MAX_LENGTH) > 0) {
        if (const char* matched = matchLangTag(toLowerAscii(toUtf8(buf)), false)) return matched;
    }
#endif
    return "en";
}

namespace { std::atomic<int> chosenLanguage{-1}; }

void useLanguage(std::string_view pref) {
    const std::string norm = normalizePreference(pref);
    chosenLanguage = norm == "system" ? -1 : langIndex(norm);
}

std::string currentLanguage() {
    const int chosen = chosenLanguage;
    return chosen < 0 ? detectSystemLanguage() : kLangCodes[chosen];
}

std::string resolveLanguage(std::string_view pref) {
    std::string norm = normalizePreference(pref);
    if (norm == "system") return detectSystemLanguage();
    return norm;
}

std::wstring tr(std::string_view lang, Key key) {
    std::string resolved = (lang == "system" || lang.empty()) ? currentLanguage() : std::string(lang);
    int idx = langIndex(resolved);
    size_t k = static_cast<size_t>(key);
    if (k >= kKeyCount) return {};
    std::string_view s = lookupBlob(kBlobs[idx], k);
    if (s.empty() && idx != 0) s = lookupBlob(kBlobs[0], k);
    return toWide(s);
}

std::string text(const std::string& english) {
    char out[8192];
    return tr_text_in(currentLanguage().c_str(), english.c_str(), out, sizeof(out)) ? out : english;
}

std::wstring text(const std::wstring& english) {
    return toWide(text(toUtf8(english)));
}

std::wstring format(std::wstring tmpl, std::wstring_view token, std::wstring_view value) {
    size_t pos = 0;
    while ((pos = tmpl.find(token, pos)) != std::wstring::npos) {
        tmpl.replace(pos, token.size(), value);
        pos += value.size();
    }
    return tmpl;
}

std::wstring toWide(std::string_view utf8) {
    if (utf8.empty()) return {};
#ifdef _WIN32
    int n = MultiByteToWideChar(CP_UTF8, 0, utf8.data(), int(utf8.size()), nullptr, 0);
    std::wstring out((std::max)(0, n), L'\0');
    if (n > 0) MultiByteToWideChar(CP_UTF8, 0, utf8.data(), int(utf8.size()), out.data(), n);
    return out;
#else
    std::wstring out;
    out.reserve(utf8.size());
    for (size_t i = 0; i < utf8.size();) {
        const unsigned char c = static_cast<unsigned char>(utf8[i]);
        uint32_t cp = 0xFFFDu;
        if (c < 0x80u) { cp = c; i += 1; }
        else if ((c & 0xE0u) == 0xC0u && i + 1 < utf8.size()) {
            cp = ((c & 0x1Fu) << 6) | (static_cast<unsigned char>(utf8[i + 1]) & 0x3Fu); i += 2;
        } else if ((c & 0xF0u) == 0xE0u && i + 2 < utf8.size()) {
            cp = ((c & 0x0Fu) << 12) | ((static_cast<unsigned char>(utf8[i + 1]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(utf8[i + 2]) & 0x3Fu); i += 3;
        } else if ((c & 0xF8u) == 0xF0u && i + 3 < utf8.size()) {
            cp = ((c & 0x07u) << 18) | ((static_cast<unsigned char>(utf8[i + 1]) & 0x3Fu) << 12) |
                 ((static_cast<unsigned char>(utf8[i + 2]) & 0x3Fu) << 6) |
                 (static_cast<unsigned char>(utf8[i + 3]) & 0x3Fu); i += 4;
        } else { i += 1; }
        out.push_back(static_cast<wchar_t>(cp));
    }
    return out;
#endif
}

std::string toUtf8(std::wstring_view wide) {
    if (wide.empty()) return {};
#ifdef _WIN32
    int n = WideCharToMultiByte(CP_UTF8, 0, wide.data(), int(wide.size()), nullptr, 0, nullptr, nullptr);
    std::string out((std::max)(0, n), '\0');
    if (n > 0) WideCharToMultiByte(CP_UTF8, 0, wide.data(), int(wide.size()), out.data(), n, nullptr, nullptr);
    return out;
#else
    std::string out;
    out.reserve(wide.size());
    for (wchar_t wc : wide) {
        const uint32_t cp = static_cast<uint32_t>(wc);
        if (cp <= 0x7Fu) { out.push_back(static_cast<char>(cp)); }
        else if (cp <= 0x7FFu) {
            out.push_back(static_cast<char>(0xC0u | (cp >> 6)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        } else if (cp <= 0xFFFFu) {
            out.push_back(static_cast<char>(0xE0u | (cp >> 12)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        } else {
            out.push_back(static_cast<char>(0xF0u | (cp >> 18)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 12) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | ((cp >> 6) & 0x3Fu)));
            out.push_back(static_cast<char>(0x80u | (cp & 0x3Fu)));
        }
    }
    return out;
#endif
}

} // namespace tv::i18n
