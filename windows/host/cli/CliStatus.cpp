#include "CliInternal.h"
#include "DirectNetwork.h"
#include "Tailnet.h"
#include "media/VirtualDisplayPolicy.h"
#include <windows.h>
#include <algorithm>
#include <cmath>
#include <cstdio>

namespace tv::cli {
namespace {

struct PeerDiscovery {
    std::vector<std::string> lines;
    std::string error;
};

PeerDiscovery discoverPeerLines() {
    PeerDiscovery out;
    auto res = readTailnet();
    if (!res.ok()) {
        out.error = res.error.empty() ? "Could not query Tailscale." : res.error;
        return out;
    }
    auto found = availableDesktops(res.net.peers);
    for (const auto& peer : found) {
        if (peer.dns.empty()) continue;
        std::string name = peer.name.empty() ? peer.dns : peer.name;
        std::string meta;
        if (!peer.os.empty()) meta += peer.os + ", ";
        meta += "online";
        std::string route = peer.networkPath;
        if (peer.latencyMs) {
            if (!route.empty()) route += " ";
            route += std::to_string(*peer.latencyMs) + "ms";
        }
        if (!route.empty()) meta += ", " + route;
        out.lines.push_back(name + " (" + meta + "): https://" + peer.dns + ":7443");
    }
    return out;
}

std::string windowsVersionString() {
    using RtlGetVersionFn = LONG(WINAPI*)(OSVERSIONINFOW*);
    OSVERSIONINFOW vi{};
    vi.dwOSVersionInfoSize = sizeof(vi);
    if (HMODULE nt = GetModuleHandleW(L"ntdll.dll")) {
        auto fn = reinterpret_cast<RtlGetVersionFn>(GetProcAddress(nt, "RtlGetVersion"));
        if (fn && fn(&vi) == 0) {
            return std::to_string(vi.dwMajorVersion) + "." +
                   std::to_string(vi.dwMinorVersion) + "." +
                   std::to_string(vi.dwBuildNumber);
        }
    }
    return "unknown";
}

} // namespace

std::vector<std::string> collectStatusActions(const JsonDoc& statusDoc) {
    auto status = statusDoc.root();
    const std::string url = status.str("url");
    const std::string netErr = status.str("networkError");
    auto displays = status["displays"];
    auto directObj = status["direct"];
    const bool directEnabled = directObj.boolean("enabled", false);
    const std::string directErr = directObj.str("error");
    const bool directListening = directObj.boolean("listening", directEnabled && directErr.empty());
    const bool directReady = directEnabled && directListening && directErr.empty();

    std::vector<std::string> actions;
    if (url.empty() && !directReady) {
        if (!directErr.empty()) {
            actions.push_back(directErr);
        } else {
            actions.push_back(netErr.empty() ? "Connect Tailscale and enable HTTPS on your tailnet." : netErr);
            if (netErr == kTailscaleNotInstalled) {
                actions.push_back("Viewers connect over Tailscale. Install it: https://tailscale.com/download/windows");
            }
        }
    }
    if (!displays.isArray() || displays.size() == 0) {
        actions.push_back("No active display detected. Connect or enable a display to share this PC.");
    }
    return actions;
}

int emitStatus(const JsonDoc& statusDoc, bool includePeers) {
    auto status = statusDoc.root();
    std::string url = status.str("url");
    auto updateObj = status["update"];
    std::string version = updateObj.str("current");
    if (version.empty()) version = updateObj.str("currentVersion");
    std::string availableVersion = updateObj.str("available");
    auto displays = status["displays"];
    auto directObj = status["direct"];
    const bool directEnabled = directObj.boolean("enabled", false);

    const std::vector<std::string> actions = collectStatusActions(statusDoc);
    const bool ready = actions.empty();
    std::vector<std::string> hints;
    {
        std::vector<std::string> relayedRegions;
        bool anyRelayed = false;
        status["sessions"].forEachArray([&](JsonVal sess) {
            const std::string path = sess.str("networkPath");
            if (path.rfind("relay:", 0) == 0) {
                anyRelayed = true;
                std::string region = path.substr(6);
                if (!region.empty() &&
                    std::find(relayedRegions.begin(), relayedRegions.end(), region) == relayedRegions.end()) {
                    relayedRegions.push_back(std::move(region));
                }
            }
        });
        if (anyRelayed) {
            std::string derp = "DERP";
            if (!relayedRegions.empty()) {
                derp += " (";
                for (size_t i = 0; i < relayedRegions.size(); ++i) {
                    if (i > 0) derp += ", ";
                    derp += relayedRegions[i];
                }
                derp += ")";
            }
            hints.push_back("Active session is relayed via " + derp +
                            ". Run `tailscale netcheck` and check proxy bypass (Tailscale app, 100.64.0.0/10, fd7a:115c:a1e0::/48), IPv6, or router UPnP/NAT-PMP.");
        }
    }

    say(stdout, "Device:   %s\n", status.str("name", "This PC").c_str());
    if (!version.empty()) {
        if (!availableVersion.empty() && availableVersion != version) {
            say(stdout, "Version:  %s (%s available; run `lance-remote update`)\n",
                         version.c_str(), availableVersion.c_str());
        } else {
            say(stdout, "Version:  %s\n", version.c_str());
        }
        if (const std::string err = updateObj.str("error"); !err.empty()) say(stdout, "Update:   %s\n", err.c_str());
    }
    {
        std::string codecs;
        status["codecs"].forEachArray([&](JsonVal c) {
            if (c.isString()) {
                if (!codecs.empty()) codecs += ",";
                codecs += c.str();
            }
        });
        if (codecs.empty()) codecs = "none";
        const char* service = status.boolean("remoteUnlock", false) ? "installed" : "none";
        const bool vddInstalled = status.boolean("virtualDisplayDriverInstalled", false);
        const bool vddDisabled = status.boolean("virtualDisplayDriverDisabled", false);
        const char* vdd = vdd::policy::cliVddStatusLabel(vddInstalled, vddDisabled);
        if (vddDisabled) {
            hints.push_back("Virtual Display Driver is disabled in Device Manager. Enable it under Display adapters to add a virtual display.");
        }
#if defined(_M_ARM64) || defined(__aarch64__)
        const char* arch = "arm64";
#elif defined(_M_X64) || defined(__x86_64__)
        const char* arch = "x64";
#else
        const char* arch = "x86";
#endif
        std::string hostLine = "Windows " + windowsVersionString() + " (" + arch +
                               "), service=" + service + ", codecs=" + codecs + ", vdd=" + vdd;
        if (status["lastServiceChildExitCode"].isNum()) {
            hostLine += ", lastChildExit=" + std::to_string(status.i64("lastServiceChildExitCode", 0));
            const std::string exitAt = status.str("lastServiceChildExitAt");
            if (!exitAt.empty()) hostLine += " @ " + exitAt;
        }
        say(stdout, "Host:     %s\n", hostLine.c_str());
    }
    say(stdout, "Status:   %s\n", ready ? "Ready" : "Action required");
    say(stdout, "URL:      %s\n", url.empty() ? "(unavailable)" : url.c_str());
    if (directEnabled) {
        auto d = status["direct"];
        say(stdout, "Direct:   enabled (port %d)\n", d.i32("port", int(DirectConfig::kDefaultPort)));
        d["urls"].forEachArray([](JsonVal u) {
            if (u.isString()) say(stdout, "  - %s\n", u.str().c_str());
        });
    } else {
        say(stdout, "Direct:   disabled\n");
    }
    if (!displays.isArray() || displays.size() == 0) {
        say(stdout, "Displays: none\n");
    } else {
        say(stdout, "Displays:\n");
        displays.forEachArray([](JsonVal d) {
            std::string dispName = d.str("name");
            if (dispName.empty()) dispName = d.str("id");
            if (dispName.empty()) dispName = "Display";
            const int width = d.i32("width", 0);
            const int height = d.i32("height", 0);
            const int pixelWidth = d.i32("pixelWidth", 0);
            const int pixelHeight = d.i32("pixelHeight", 0);
            const int hz = static_cast<int>(std::lround(d.num("refreshRate", 0.0)));

            std::vector<std::string> meta;
            if (width > 0 && height > 0) {
                meta.push_back(std::to_string(width) + "x" + std::to_string(height));
            }
            if (pixelWidth > 0 && pixelHeight > 0 && (pixelWidth != width || pixelHeight != height)) {
                meta.push_back(std::to_string(pixelWidth) + "x" + std::to_string(pixelHeight) + " px");
            }
            if (hz > 0) {
                meta.push_back(std::to_string(hz) + "Hz");
            }
            if (d.boolean("primary", false)) meta.push_back("primary");
            if (d.boolean("isVirtual", false)) meta.push_back("virtual");
            if (d.boolean("hdr", false)) meta.push_back("HDR");
            const std::string gpu = d.str("gpu");
            if (!gpu.empty()) meta.push_back(gpu);

            if (meta.empty()) {
                say(stdout, "  - %s\n", dispName.c_str());
            } else {
                std::string joined;
                for (size_t i = 0; i < meta.size(); ++i) {
                    if (i > 0) joined += ", ";
                    joined += meta[i];
                }
                say(stdout, "  - %s (%s)\n", dispName.c_str(), joined.c_str());
            }
        });
    }
    auto sessions = status["sessions"];
    const int connections = status.i32("connections", 0);
    if (sessions.isArray() && sessions.size() > 0) {
        say(stdout, "Sessions:\n");
        sessions.forEachArray([](JsonVal sess) {
            const int width = sess.i32("width", 0);
            const int height = sess.i32("height", 0);
            const int fps = static_cast<int>(std::lround(sess.num("fps", 0.0)));
            const std::string encoder = sess.str("encoder");
            const std::string codec = sess.str("codec");
            const std::string capture = sess.str("capture");
            const std::string colorConvert = sess.str("colorConvert");
            const std::string networkPath = sess.str("networkPath");
            const bool isDirect = sess.boolean("direct", false);
            const std::string connState = sess.str("connectionState");
            const std::string iceState = sess.str("iceState");
            const bool hasFrames = sess["framesEncoded"].isNum();
            const int64_t framesEncoded = sess.i64("framesEncoded", 0);

            std::vector<std::string> meta;
            if (width > 0 && height > 0) {
                meta.push_back(std::to_string(width) + "x" + std::to_string(height));
            }
            if (fps > 0) {
                meta.push_back(std::to_string(fps) + "fps");
            }
            if (!encoder.empty()) {
                meta.push_back(encoder);
            } else if (!codec.empty()) {
                meta.push_back(codec);
            }
            if (!capture.empty()) {
                meta.push_back(capture);
            }
            if (!colorConvert.empty()) {
                meta.push_back(colorConvert);
            }
            if (!networkPath.empty()) {
                meta.push_back(networkPath);
            } else if (isDirect) {
                meta.push_back("direct");
            }
            if (!connState.empty()) {
                meta.push_back(connState);
            }
            if (!iceState.empty() && iceState != "connected") {
                meta.push_back("ice=" + iceState);
            }
            if (hasFrames) {
                meta.push_back("frames=" + std::to_string(framesEncoded));
            }

            if (!meta.empty()) {
                std::string joined;
                for (size_t i = 0; i < meta.size(); ++i) {
                    if (i > 0) joined += ", ";
                    joined += meta[i];
                }
                say(stdout, "  - %s\n", joined.c_str());
            } else {
                const std::string id = sess.str("id");
                say(stdout, "  - %s\n", id.empty() ? "active" : id.c_str());
            }
        });
    } else if (connections > 0) {
        say(stdout, "Sessions: %d\n", connections);
    } else {
        say(stdout, "Sessions: none\n");
    }
    const std::string lastSessionErr = status.str("lastSessionError");
    if (!lastSessionErr.empty()) {
        say(stdout, "LastError: %s\n", lastSessionErr.c_str());
    }
    if (includePeers) {
        auto peers = discoverPeerLines();
        if (!peers.error.empty()) {
            say(stdout, "Peers:    unavailable (%s)\n", peers.error.c_str());
        } else if (peers.lines.empty()) {
            say(stdout, "Peers:    none\n");
        } else {
            say(stdout, "Peers:\n");
            for (const auto& line : peers.lines) {
                say(stdout, "  - %s\n", line.c_str());
            }
        }
    }
    if (!actions.empty()) {
        say(stdout, "\nAction required:\n");
        for (const auto& item : actions) {
            say(stdout, "  - %s\n", item.c_str());
        }
    }
    if (!hints.empty()) {
        say(stdout, "\nHints:\n");
        for (const auto& item : hints) {
            say(stdout, "  - %s\n", item.c_str());
        }
    }
    if (!actions.empty() || !hints.empty()) {
        say(stdout, "\nHelp:     https://github.com/DAWUNJUNG/lance-remote/blob/main/SKILL.md\n");
    }
    std::fflush(stdout);
    return 0;
}

int runStatus() {
    auto status = fetchStatus();
    if (!status) {
        say(stderr, "Status:   Not running\n");
        auto peers = discoverPeerLines();
        if (!peers.error.empty()) {
            say(stderr, "Peers:    unavailable (%s)\n", peers.error.c_str());
        } else if (peers.lines.empty()) {
            say(stderr, "Peers:    none\n");
        } else {
            say(stderr, "Peers:\n");
            for (const auto& line : peers.lines) {
                say(stderr, "  - %s\n", line.c_str());
            }
        }
        say(stderr, "\nAction required:\n  - Lance Remote is not running. Run `lance-remote start`.\n");
        std::fflush(stderr);
        return 1;
    }
    return emitStatus(*status, true);
}

} // namespace tv::cli
