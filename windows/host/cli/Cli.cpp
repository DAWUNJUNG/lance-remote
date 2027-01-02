#include "Cli.h"
#include "CliInternal.h"
#include "DirectNetwork.h"
#include "HttpClient.h"
#include "I18n.h"
#include "SettingsStore.h"
#include "Tailnet.h"
#include "WakeOnLAN.h"
#include <windows.h>
#include <shellapi.h>
#include <winhttp.h>
#include <algorithm>
#include <charconv>
#include <cstdarg>
#include <cstdio>
#include <ctime>

namespace tv {
namespace {
using cli::fail;
using cli::fetchStatus;

std::string utf8(const std::wstring& w) {
    if (w.empty()) return {};
    int n = WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), nullptr, 0, nullptr, nullptr);
    std::string out(n, '\0');
    WideCharToMultiByte(CP_UTF8, 0, w.data(), int(w.size()), out.data(), n, nullptr, nullptr);
    return out;
}

void attachParentConsoleIfNeeded() {
    HANDLE out = GetStdHandle(STD_OUTPUT_HANDLE);
    HANDLE err = GetStdHandle(STD_ERROR_HANDLE);
    auto isRedirected = [](HANDLE h) {
        if (!h || h == INVALID_HANDLE_VALUE) return false;
        DWORD t = GetFileType(h);
        return t == FILE_TYPE_PIPE || t == FILE_TYPE_DISK;
    };
    const bool outRedir = isRedirected(out);
    const bool errRedir = isRedirected(err);
    if (outRedir && errRedir) return;
    if (AttachConsole(ATTACH_PARENT_PROCESS)) {
        FILE* f = nullptr;
        if (!outRedir) freopen_s(&f, "CONOUT$", "w", stdout);
        if (!errRedir) freopen_s(&f, "CONOUT$", "w", stderr);
    }
}

struct HttpResult {
    DWORD status = 0;
    DWORD winHttpError = 0;
    std::string body;
};

bool isHostNotRunningError(DWORD err) {
    return err == ERROR_WINHTTP_CANNOT_CONNECT;
}

HttpResult localApi(const wchar_t* method, const wchar_t* path, const std::string& body = {}, int receiveTimeoutMs = 3000) {
    std::wstring headers = body.empty()
        ? L"Origin: http://127.0.0.1:17581\r\n"
        : L"Origin: http://127.0.0.1:17581\r\nContent-Type: application/json\r\n";
    if (const std::string localKey = settings::readLocalKey(); !localKey.empty()) {
        headers += settings::kLocalKeyHeaderW;
        headers += L": ";
        headers += i18n::toWide(localKey);
        headers += L"\r\n";
    }
    tv::http::RequestOptions opts;
    opts.method = method;
    opts.path = path;
    opts.headers = headers.c_str();
    opts.body = body;
    opts.maxBytes = 1024 * 1024;
    auto resp = tv::http::requestDirect(L"127.0.0.1", 17581, opts, 1500, 1500, 2000, receiveTimeoutMs);
    HttpResult res;
    res.status = resp.status;
    res.winHttpError = resp.winHttpError;
    res.body = std::move(resp.body);
    return res;
}

void printHelp() {
    cli::say(stdout, "Lance Remote - Remote desktop over Tailscale\n"
        "\n"
        "Usage:\n"
        "  lance-remote                         Open the Lance Remote desktop window\n"
        "  lance-remote start [--headless]      Launch host in background and wait until ready\n"
        "  lance-remote stop                    Stop the running Lance Remote host\n"
        "  lance-remote status                  Show host status, URL, displays, and online peers\n"
        "  lance-remote url                     Print this device's HTTPS remote desktop URL\n"
        "  lance-remote update                  Check for updates and install if available\n"
        "  lance-remote direct on [--port N]    Enable Direct Network (LAN / VPN) listener\n"
        "  lance-remote direct off              Disable Direct Network listener\n"
        "  lance-remote direct rotate-token     Generate a new Direct Network passcode\n"
        "  lance-remote display add [--width W] [--height H] [--hidpi]\n"
        "                                     Create or resize the virtual display\n"
        "  lance-remote display remove          Remove the virtual display\n"
        "  lance-remote wake <peer|mac>         Send Wake-on-LAN packet to an offline peer or MAC\n"
        "  lance-remote devices                 Show who may control this PC, and who is asking\n"
        "  lance-remote devices allow <number>  Say yes to the device that shows this number\n"
        "  lance-remote devices refuse <number> Say no to it\n"
        "  lance-remote devices remove <device> Take a device off the list\n"
        "  lance-remote devices on|off          Ask before a new device may connect, or do not\n"
        "  lance-remote --help                  Show this help message\n"
        "\n"
        "Troubleshooting & agent guide: https://github.com/DAWUNJUNG/lance-remote/blob/main/SKILL.md\n");
    std::fflush(stdout);
}

int runUrl() {
    auto status = fetchStatus();
    if (!status) {
        return fail("Lance Remote is not running. Run `lance-remote start` first.");
    }
    auto url = status->root().str("url");
    if (url.empty()) {
        auto reason = status->root().str("networkError");
        return fail(reason.empty() ? "Tailscale HTTPS URL is not ready yet." : reason);
    }
    cli::say(stdout, "%s\n", url.c_str());
    std::fflush(stdout);
    return 0;
}

int runUpdate() {
    auto checkRes = localApi(L"POST", L"/api/update/check", R"({"manual":true})", 15000);
    if (checkRes.status == 0) {
        if (isHostNotRunningError(checkRes.winHttpError)) {
            return fail("Lance Remote is not running. Run `lance-remote start` first.");
        }
        return fail(checkRes.winHttpError == ERROR_WINHTTP_TIMEOUT
                        ? "Timed out waiting for Lance Remote host to check for updates."
                        : ("Could not communicate with Lance Remote host (WinHTTP error " +
                           std::to_string(checkRes.winHttpError) + ")."));
    }
    auto checkDoc = JsonDoc::parse(checkRes.body);
    if (checkRes.status != 200 || !checkDoc.isObject()) {
        std::string err = checkDoc.isObject() ? checkDoc.root().str("error") : "";
        return fail(err.empty() ? "Could not check for updates." : err);
    }
    auto root = checkDoc.root();
    if (!root.boolean("ok", true)) {
        std::string err = root.str("error");
        return fail(err.empty() ? "Could not check for updates." : err);
    }
    auto updateObj = root["update"];
    std::string current = root.str("currentVersion");
    if (current.empty()) current = updateObj.str("current");
    const bool updateAvailable = root.boolean("updateAvailable", false);
    std::string latest = updateObj.str("available");
    if (!updateAvailable || latest.empty() || latest == current) {
        if (current.empty()) {
            cli::say(stdout, "Up to date.\n");
        } else {
            cli::say(stdout, "Up to date (%s).\n", current.c_str());
        }
        std::fflush(stdout);
        return 0;
    }

    auto installRes = localApi(L"POST", L"/api/update/install", {}, 15000);
    if (installRes.status == 0) {
        if (isHostNotRunningError(installRes.winHttpError)) {
            return fail("Lance Remote is not running. Run `lance-remote start` first.");
        }
        return fail(installRes.winHttpError == ERROR_WINHTTP_TIMEOUT
                        ? "Timed out waiting for Lance Remote host to start update."
                        : ("Could not communicate with Lance Remote host (WinHTTP error " +
                           std::to_string(installRes.winHttpError) + ")."));
    }
    auto installDoc = JsonDoc::parse(installRes.body);
    if (installRes.status != 200) {
        std::string err = installDoc.isObject() ? installDoc.root().str("error") : "";
        return fail(err.empty() ? "Could not start update." : err);
    }
    cli::say(stdout, "Updating %s -> %s...\n", current.c_str(), latest.c_str());
    std::fflush(stdout);
    return 0;
}

std::optional<int> parseIntStrict(std::string_view s) {
    if (s.empty()) return std::nullopt;
    int v = 0;
    auto [end, ec] = std::from_chars(s.data(), s.data() + s.size(), v);
    if (ec != std::errc{} || end != s.data() + s.size()) return std::nullopt;
    return v;
}

std::optional<int> intFlag(const std::string& name, const std::vector<std::string>& args) {
    for (size_t i = 0; i + 1 < args.size(); ++i) {
        if (args[i] == name) {
            return parseIntStrict(args[i + 1]);
        }
    }
    return std::nullopt;
}

int runDirect(const std::vector<std::string>& args) {
    if (args.size() < 3) {
        return fail("Usage: lance-remote direct on [--port N] | off | rotate-token");
    }
    const std::string& action = args[2];
    auto payloadDoc = MutJsonDoc::object();
    std::optional<bool> setEnabled;
    std::optional<int> setPort;
    bool rotateToken = false;
    if (action == "on") {
        setEnabled = true;
        payloadDoc.root().set("enabled", true);
        if (auto port = intFlag("--port", args)) {
            setPort = *port;
            payloadDoc.root().set("port", *port);
        }
    } else if (action == "off") {
        setEnabled = false;
        payloadDoc.root().set("enabled", false);
    } else if (action == "rotate-token") {
        rotateToken = true;
        payloadDoc.root().set("rotateToken", true);
    } else {
        return fail("Unknown direct subcommand: " + action);
    }

    auto res = localApi(L"POST", L"/api/direct", payloadDoc.dump(), 10000);
    if (res.status == 0) {
        if (!isHostNotRunningError(res.winHttpError)) {
            return fail(res.winHttpError == ERROR_WINHTTP_TIMEOUT
                            ? "Timed out waiting for Lance Remote host to update Direct Network settings."
                            : ("Could not communicate with Lance Remote host (WinHTTP error " +
                               std::to_string(res.winHttpError) + ")."));
        }
        DirectConfig cfg = loadDirectConfig();
        if (setEnabled) cfg.enabled = *setEnabled;
        if (setPort) {
            if (!isValidDirectPort(*setPort))
                return fail("Direct port must be between 1024 and 65535 (excluding 7443 and 17581).");
            cfg.port = static_cast<uint16_t>(*setPort);
        }
        if (rotateToken || (cfg.enabled && cfg.token.empty())) {
            std::string tokErr;
            cfg.token = generateDirectToken(&tokErr);
            if (cfg.token.empty()) return fail(tokErr.empty() ? "Failed to generate random token" : tokErr);
        }
        std::string saveErr;
        if (!saveDirectConfig(cfg, &saveErr)) {
            return fail(saveErr.empty() ? "Could not save Direct Network settings." : saveErr);
        }
        cli::say(stdout, "Direct:   %s (port %d; starts on next `lance-remote start`)\n",
                     cfg.enabled ? "enabled" : "disabled", cfg.port);
        if (cfg.enabled && !cfg.token.empty()) {
            auto ifaces = listDirectInterfaces();
            if (!ifaces.empty()) {
                cli::say(stdout, "URLs:\n");
                for (const auto& iface : ifaces) {
                    auto u = directShareURL(iface.address, cfg.port, cfg.token);
                    cli::say(stdout, "  - %s\n", u.c_str());
                }
            }
        }
        std::fflush(stdout);
        return 0;
    }

    auto parsed = JsonDoc::parse(res.body);
    if (res.status != 200 || !parsed.isObject()) {
        std::string err = parsed.isObject() ? parsed.root().str("error") : "";
        return fail(err.empty() ? "Could not update Direct Network settings." : err);
    }
    bool enabled = parsed.root().boolean("enabled", false);
    int port = parsed.root().i32("port", int(DirectConfig::kDefaultPort));
    cli::say(stdout, "Direct:   %s (port %d)\n", enabled ? "enabled" : "disabled", port);
    if (enabled && parsed["urls"].isArray() && parsed["urls"].size() > 0) {
        cli::say(stdout, "URLs:\n");
        parsed["urls"].forEachArray([](JsonVal u) {
            if (u.isString()) cli::say(stdout, "  - %s\n", u.str().c_str());
        });
    }
    std::fflush(stdout);
    return 0;
}

int runDisplay(const std::vector<std::string>& args) {
    if (args.size() < 3) {
        return fail("Usage: lance-remote display <add|remove> [--width W] [--height H] [--hidpi]");
    }
    const auto& action = args[2];
    if (action == "remove") {
        auto res = localApi(L"DELETE", L"/api/displays/virtual", {}, 15000);
        if (res.status == 0) {
            return fail("Lance Remote is not running. Run `lance-remote start` first.");
        }
        auto parsed = JsonDoc::parse(res.body);
        if (res.status != 200) {
            std::string err = parsed.isObject() ? parsed.root().str("error") : "";
            return fail(err.empty() ? "Could not remove virtual display." : err);
        }
        cli::say(stdout, "Display:  removed\n");
        std::fflush(stdout);
        return 0;
    }
    if (action != "add") {
        return fail("Unknown display action `" + action + "`. Expected `add` or `remove`.");
    }

    int width = 1920, height = 1080;
    bool hiDPI = false;
    for (size_t i = 3; i < args.size(); ++i) {
        if (args[i] == "--hidpi") { hiDPI = true; continue; }
        if ((args[i] == "--width" || args[i] == "--height") && i + 1 < args.size()) {
            const bool isW = (args[i] == "--width");
            int val = parseIntStrict(args[++i]).value_or(0);
            if (val < 640 || val > 32768) {
                return fail("Invalid display dimension. Expected an integer between 640 and 32768.");
            }
            if (isW) width = val; else height = val;
        } else {
            return fail("Unknown option `" + args[i] + "`.");
        }
    }

    auto payloadDoc = MutJsonDoc::object();
    payloadDoc.root().set("width", width).set("height", height).set("hiDPI", hiDPI);
    auto res = localApi(L"POST", L"/api/displays", payloadDoc.dump(), 15000);
    if (res.status == 0) {
        return fail("Lance Remote is not running. Run `lance-remote start` first.");
    }
    auto parsed = JsonDoc::parse(res.body);
    if (res.status != 200 || !parsed.isObject()) {
        std::string err = parsed.isObject() ? parsed.root().str("error") : "";
        return fail(err.empty() ? "Could not create virtual display." : err);
    }
    cli::say(stdout, "Display:  %dx%d (%dx%d px)\n",
                 parsed.root().i32("width", width), parsed.root().i32("height", height),
                 parsed.root().i32("pixelWidth", width), parsed.root().i32("pixelHeight", height));
    std::fflush(stdout);
    return 0;
}

int runWake(const std::vector<std::string>& args) {
    std::string target;
    std::string broadcastOverride;
    for (size_t i = 2; i < args.size(); ++i) {
        const auto& arg = args[i];
        if (arg == "--broadcast") {
            if (i + 1 >= args.size()) return fail("Missing IPv4 address after --broadcast.");
            broadcastOverride = args[++i];
        } else if (arg == "--help" || arg == "-h") {
            cli::say(stdout, "Usage: lance-remote wake <peer|mac> [--broadcast <ip>]\n");
            std::fflush(stdout);
            return 0;
        } else if (!arg.empty() && arg[0] == '-') {
            return fail("Unknown flag: " + arg);
        } else if (target.empty()) {
            target = arg;
        } else {
            return fail("Unexpected argument: " + arg);
        }
    }
    if (target.empty()) {
        return fail("Usage: lance-remote wake <peer|mac> [--broadcast <ip>]");
    }
    if (!broadcastOverride.empty() && !wol::isValidBroadcastIPv4(broadcastOverride)) {
        return fail("Invalid broadcast IPv4 address: " + broadcastOverride);
    }

    auto cached = wol::findCachedPeer(target);
    auto targetInterfaces = wol::resolveInterfaces(target, cached ? &*cached : nullptr);
    auto rawMac = wol::normalizeMac(target);
    if (targetInterfaces.empty()) {
        if (rawMac) {
            std::string err;
            if (!wol::sendMagicPacket(*rawMac, broadcastOverride, &err)) {
                return fail(err.empty() ? "Could not send Wake-on-LAN packet." : err);
            }
            cli::say(stdout, "Wake packet sent via %s (%s).\n", deviceName().c_str(), rawMac->c_str());
            std::fflush(stdout);
            return 0;
        }
        return fail("No cached MAC address found for '" + target +
                    "'. Run `lance-remote status` while the peer is online first, or pass a MAC address (XX:XX:XX:XX:XX:XX).");
    }

    std::vector<TailnetPeer> onlinePeers;
    const auto localLans = wol::activeLanInterfaces();
    bool hasLocalMatch = false;
    for (const auto& iface : targetInterfaces) {
        if (wol::matchesSubnet(localLans, iface.subnet, iface.ip)) {
            hasLocalMatch = true;
            break;
        }
    }
    if (!hasLocalMatch) {
        auto ts = readTailnet();
        if (ts.ok()) {
            onlinePeers = availableDesktops(ts.net.peers);
        }
    }

    auto wr = wol::wakeInterfaces(targetInterfaces, broadcastOverride, onlinePeers, deviceName(), &localLans);
    if (!wr.ok) {
        return fail(wr.error.empty() ? "Could not send Wake-on-LAN packet." : wr.error);
    }
    cli::say(stdout, "Wake packet sent via %s (%s).\n", wr.via.c_str(), wr.mac.c_str());
    std::fflush(stdout);
    return 0;
}

int runDevices(const std::vector<std::string>& args) {
    const std::string action = args.size() > 2 ? args[2] : std::string{};
    const bool named = action == "allow" || action == "refuse" || action == "remove";
    if (args.size() != (named ? 4u : action.empty() ? 2u : 3u) || !(named || action.empty() || action == "on" || action == "off"))
        return fail("Usage: lance-remote devices [allow <number> | refuse <number> | remove <device> | on | off]");

    JsonDoc list;
    const auto call = [&](const wchar_t* method, const std::string& body, std::string& error) {
        const auto res = localApi(method, L"/api/devices", body);
        list = JsonDoc::parse(res.body);
        if (res.status == 200 && list.isObject()) return true;
        error = list.root().str("error");
        if (res.status == 0) error = "Lance Remote is not running. Run `lance-remote start` first.";
        else if (error.empty()) error = "Could not read the list of devices.";
        return false;
    };
    std::string error;
    if (!call(L"GET", {}, error)) return fail(error);
    if (!action.empty()) {
        auto body = MutJsonDoc::object();
        if (action == "on" || action == "off") {
            body.root().set("on", action == "on");
        } else if (action == "remove") {
            std::string id;
            int found = 0;
            list["allowed"].forEachArray([&](JsonVal device) {
                if (device.str("id") == args[3]) { id = args[3]; found = -1; }
                if (found < 0 || _wcsicmp(i18n::toWide(device.str("name")).c_str(), i18n::toWide(args[3]).c_str()) != 0) return;
                id = device.str("id");
                ++found;
            });
            if (!found) return fail("This device is not in the list.");
            if (found > 1) return fail("More than one device has this name. Use its ID.");
            body.root().set("remove", id);
        } else {
            std::string id;
            list["asking"].forEachArray([&](JsonVal question) { if (question.str("number") == args[3]) id = question.str("id"); });
            if (id.empty()) return fail("Nobody is asking with the number " + args[3] + ".");
            body.root().set(action.c_str(), id);
        }
        if (!call(L"POST", body.dump(), error)) return fail(error);
    }

    cli::say(stdout, list.root().boolean("on") ? "New devices: wait for a yes\n" : "New devices: connect without asking\n");
    if (list["asking"].size()) cli::say(stdout, "Asking:\n");
    list["asking"].forEachArray([](JsonVal question) {
        cli::say(stdout, "  - %s: %s\n", question.str("number").c_str(), question.str("name").c_str());
    });
    cli::say(stdout, list["allowed"].size() ? "Allowed:\n" : "Allowed: none\n");
    list["allowed"].forEachArray([](JsonVal device) {
        cli::say(stdout, "  - %s (%s, ID %s)\n", device.str("name").c_str(), device.boolean("online") ? "online" : "offline", device.str("id").c_str());
    });
    if (list["log"].size()) cli::say(stdout, "Last entries:\n");
    int shown = 0;
    list["log"].forEachArray([&](JsonVal entry) {
        if (++shown > 10) return;
        const std::time_t at = static_cast<std::time_t>(entry.i64("at"));
        std::tm local{};
        char time[32] = "?";
        if (localtime_s(&local, &at) == 0) std::strftime(time, sizeof(time), "%Y-%m-%d %H:%M", &local);
        cli::say(stdout, "  - %s, %s, %s\n", time, entry.str("what").c_str(), entry.str("name").c_str());
    });
    std::fflush(stdout);
    return 0;
}

} // namespace

namespace cli {
void say(std::FILE* stream, const char* format, ...) {
    va_list args, again;
    va_start(args, format);
    va_copy(again, args);
    std::string line(static_cast<size_t>((std::max)(0, std::vsnprintf(nullptr, 0, format, args))), '\0');
    std::vsnprintf(line.data(), line.size() + 1, format, again);
    va_end(again);
    va_end(args);
    // A console speaks English or Korean; the other languages are for the windows.
    std::fputs((resolvedLanguage() == "ko" ? i18n::text(line) : line).c_str(), stream);
}

int fail(const std::string& msg) {
    cli::say(stderr, "Error: %s\n", msg.c_str());
    std::fflush(stderr);
    return 1;
}

std::optional<JsonDoc> fetchStatus() {
    auto res = localApi(L"GET", L"/api/status");
    if (res.status != 200) return std::nullopt;
    auto parsed = JsonDoc::parse(res.body);
    if (!parsed.isObject()) return std::nullopt;
    return parsed;
}
} // namespace cli

std::vector<std::string> commandLineArgs() {
    int argc = 0;
    LPWSTR* argv = CommandLineToArgvW(GetCommandLineW(), &argc);
    std::vector<std::string> out;
    if (argv) {
        out.reserve(argc);
        for (int i = 0; i < argc; ++i) out.push_back(utf8(argv[i]));
        LocalFree(argv);
    }
    return out;
}

bool isCliCommand(const std::vector<std::string>& args) {
    if (args.size() < 2) return false;
    const auto& cmd = args[1];
    return cmd == "start" || cmd == "stop" || cmd == "url" || cmd == "status" ||
           cmd == "update" || cmd == "direct" || cmd == "display" || cmd == "wake" || cmd == "devices" ||
           cmd == "help" || cmd == "--help" || cmd == "-h";
}

int runCli(const std::vector<std::string>& args, bool attachConsole) {
    if (attachConsole) attachParentConsoleIfNeeded();
    SetConsoleOutputCP(CP_UTF8);
    if (args.size() < 2) {
        printHelp();
        return 0;
    }
    const auto& cmd = args[1];
    if (cmd == "help" || cmd == "--help" || cmd == "-h") {
        printHelp();
        return 0;
    }
    if (cmd == "start") return cli::runStart();
    if (cmd == "stop") return cli::runStop();
    if (cmd == "url") return runUrl();
    if (cmd == "status") return cli::runStatus();
    if (cmd == "update") return runUpdate();
    if (cmd == "direct") return runDirect(args);
    if (cmd == "display") return runDisplay(args);
    if (cmd == "wake") return runWake(args);
    if (cmd == "devices") return runDevices(args);
    printHelp();
    return 2;
}
} // namespace tv
