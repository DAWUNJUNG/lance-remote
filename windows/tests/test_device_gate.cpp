#include <winsock2.h>
#include <ws2tcpip.h>
#include "DirectNetwork.h"
#include "HostInternal.h"
#include "SettingsStore.h"
#include "WinFs.h"
#include <atomic>
#include <cstdio>
#include <string>
#include <thread>
#include <utility>
#include <vector>

// The real routes over loopback: what a device that joined the tailnet later gets before and after a person said yes.
using namespace tv;
using namespace tv::host_detail;
using Clock = std::chrono::steady_clock;

namespace {
int failures = 0;
void check(bool ok, const std::string& label) {
    if (ok) return;
    std::fprintf(stderr, "FAIL: %s\n", label.c_str());
    ++failures;
}

using Headers = std::vector<std::pair<std::string, std::string>>;
struct Answer {
    int status = 0;
    std::string headers, body;
    std::string str(const char* key) const { return JsonDoc::parse(body).root().str(key); }
};

Answer request(int port, const std::string& method, const std::string& path, const Headers& headers, const std::string& body = {}) {
    Answer out;
    SOCKET fd = socket(AF_INET, SOCK_STREAM, IPPROTO_TCP);
    if (fd == INVALID_SOCKET) return out;
    // An answer that waits for a body it was never sent shows as no answer.
    DWORD patience = 10000;
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, reinterpret_cast<const char*>(&patience), sizeof(patience));
    sockaddr_in address{};
    address.sin_family = AF_INET;
    address.sin_port = htons(static_cast<uint16_t>(port));
    inet_pton(AF_INET, "127.0.0.1", &address.sin_addr);
    if (connect(fd, reinterpret_cast<sockaddr*>(&address), sizeof(address)) != 0) {
        closesocket(fd);
        return out;
    }
    std::string text = method + " " + path + " HTTP/1.1\r\nConnection: close\r\n";
    for (const auto& [key, value] : headers) text += key + ": " + value + "\r\n";
    if (!body.empty()) text += "Content-Length: " + std::to_string(body.size()) + "\r\n";
    text += "\r\n" + body;
    send(fd, text.data(), static_cast<int>(text.size()), 0);
    std::string raw;
    char buffer[4096];
    for (int n; (n = recv(fd, buffer, sizeof(buffer), 0)) > 0;) raw.append(buffer, static_cast<size_t>(n));
    closesocket(fd);
    const size_t end = raw.find("\r\n\r\n");
    if (end == std::string::npos) return out;
    out.headers = raw.substr(0, end);
    out.body = raw.substr(end + 4);
    out.status = std::atoi(out.headers.c_str() + out.headers.find(' ') + 1);
    return out;
}

TailnetPeer peer(const char* id, const char* ip, const char* name, const char* dns) {
    TailnetPeer out;
    out.id = id;
    out.name = name;
    out.dns = dns;
    out.os = "linux";
    out.ips = {ip};
    return out;
}

constexpr char kHost[] = "win.ts.net:7443", kPhone[] = "100.64.0.20", kNew[] = "100.64.0.30", kUnknown[] = "100.64.0.40";
} // namespace

int main() {
    wchar_t temp[MAX_PATH]{};
    GetTempPathW(MAX_PATH, temp);
    const auto dir = fs::join(temp, L"tr_gate_" + std::to_wstring(GetCurrentProcessId()));
    CreateDirectoryW(dir.c_str(), nullptr);
    {
        HANDLE page = CreateFileW(fs::join(dir, L"index.html").c_str(), GENERIC_WRITE, 0, nullptr, CREATE_ALWAYS, 0, nullptr);
        const std::string html = "<html><script src=\"app.js\"></script></html>";
        DWORD written = 0;
        WriteFile(page, html.data(), static_cast<DWORD>(html.size()), &written, nullptr);
        CloseHandle(page);
    }

    // The file: private like settings.json, and one that cannot be read is not the same as none.
    {
        const auto store = fs::join(dir, L"store");
        const auto path = fs::join(store, L"devices.json");
        bool missing = false;
        check(settings::readDevices(missing, path).empty() && missing, "no file yet");
        check(settings::writeDevices("{\"on\":true}", path), "write devices.json");
        check(settings::verifyLocalKeyAcl(path, true) && settings::verifyLocalKeyAcl(store, true), "devices.json is private");
        check(settings::readDevices(missing, path) == "{\"on\":true}" && !missing, "read devices.json");
        check(settings::writeDevices("", path) && settings::readDevices(missing, path).empty() && !missing, "an empty file is not a missing one");
        DeleteFileW(path.c_str());
        CreateDirectoryW(path.c_str(), nullptr);
        check(settings::readDevices(missing, path).empty() && !missing, "a folder in its place is not a missing file");
        RemoveDirectoryW(path.c_str());
        RemoveDirectoryW(store.c_str());
    }

    HostState state;
    state.web = dir;
    state.available = [] { return std::vector<Display>{}; };
    state.localKey = settings::generateLocalKey();
    state.net.authority = kHost;
    state.net.ip = "100.64.0.10";
    state.net.selfIps = {"100.64.0.10"};
    state.net.peers = {peer("nPhone", kPhone, "phone", "phone.ts.net")};
    state.peersAt = Clock::now();
    state.tailscaleProxyVerifier = [](int, int) { return true; };
    state.directCfg.enabled = true;
    state.directCfg.token = "A3K9M7";
    state.devices.random = settings::generateLocalKey;

    // What `tailscale status` would say, and how often it was asked.
    std::mutex tailnetMutex;
    auto tailnet = state.net.peers;
    bool readable = true;
    std::atomic<int> reads{0};
    state.readPeers = [&] {
        ++reads;
        std::lock_guard lock(tailnetMutex);
        TailnetResult out;
        out.net.authority = kHost;
        out.net.peers = tailnet;
        if (!readable) out.errKind = TailnetErrKind::Transient;
        return out;
    };
    auto setTailnet = [&](std::vector<TailnetPeer> peers) { std::lock_guard lock(tailnetMutex); tailnet = std::move(peers); };
    // Makes the cached list `age` old, and the last reading long past.
    auto age = [&](int seconds) {
        std::scoped_lock lock(state.peersReader, state.mutex);
        state.peersAt = Clock::now() - std::chrono::seconds(seconds);
        state.peersTriedAt = Clock::now() - std::chrono::hours(1);
    };

    http::Server server, direct;
    const int port = server.bind_to_any_port("127.0.0.1"), directPort = direct.bind_to_any_port("127.0.0.1");
    if (port <= 0 || directPort <= 0) return 1;
    state.port = port;
    state.localHost = "127.0.0.1:" + std::to_string(port);
    state.local = [&](const Req& r) {
        return r.get_header_value("Host") == state.localHost && !r.has_header("X-Forwarded-For") &&
               constantTimeEqual(r.get_header_value(settings::kLocalKeyHeader), state.localKey);
    };
    registerTailnetAuth(server, state);
    registerCommonRoutes(server, false, state);
    registerDeviceRoutes(server, state);
    registerDirectAuth(direct, state);
    registerCommonRoutes(direct, true, state);
    std::thread worker([&] { server.listen_after_bind(); }), directWorker([&] { direct.listen_after_bind(); });

    auto from = [&](const char* ip, const char* method, const std::string& path, const std::string& body = {}, Headers extra = {}) {
        extra.insert(extra.end(), {{"Host", kHost}, {"X-Forwarded-For", ip}, {"Origin", std::string("https://") + kHost}});
        return request(port, method, path, extra, body);
    };
    auto local = [&](const char* method, const std::string& path, const std::string& body = {}) {
        return request(port, method, path, {{"Host", state.localHost}, {settings::kLocalKeyHeader, state.localKey},
                                            {"Origin", "http://" + state.localHost}}, body);
    };

    // Before the first list nobody from the tailnet gets in, as while Tailscale reconnects.
    state.devices.load("", true);
    check(from(kPhone, "GET", "/api/control-state").status == 403 && from(kPhone, "GET", "/").status == 403, "nothing before the first list");
    check(local("POST", "/api/devices", R"({"on":false})").status == 409, "no switch before the first list");
    state.devices.seed(deviceNodes(state.net.peers));
    check(from(kPhone, "GET", "/api/control-state").status == 200, "a device of the first list");
    check(from(kPhone, "GET", "/").body.find("\"asking\":0") != std::string::npos, "an allowed device gets the status in the page");

    // A device that joined later.
    setTailnet({peer("nPhone", kPhone, "phone", "phone.ts.net"), peer("nNew", kNew, "tablet", "tablet.ts.net"),
                peer("nExit", "100.64.0.50", "exit", "exit.mullvad.ts.net")});
    age(10);
    const std::pair<const char*, const char*> closed[] = {
        {"GET", "/api/status"}, {"POST", "/api/offer"}, {"POST", "/api/files/upload"}, {"GET", "/api/files/download"},
        {"GET", "/api/clipboard"}, {"POST", "/api/clipboard"}, {"GET", "/api/displays/virtual/modes"}, {"POST", "/api/displays"},
        {"DELETE", "/api/displays/virtual"}, {"GET", "/api/sessions/1"}, {"DELETE", "/api/sessions/1"}, {"POST", "/api/update/install"},
        {"POST", "/api/update/check"}, {"GET", "/api/control-state"}, {"GET", "/api/peers"}, {"POST", "/api/settings"},
        {"GET", "/api/devices"}, {"POST", "/api/devices"}, {"GET", "/api/ask"}, {"HEAD", "/api/status"}, {"GET", "/api/"}};
    for (const char* ip : {kNew, kUnknown, "100.64.0.50"}) {
        for (const auto& [method, path] : closed) {
            const auto got = from(ip, method, path);
            check(got.status == 401 && (std::string(method) == "HEAD" || (got.str("code") == "device" &&
                      got.str("error") == "This device is not allowed yet." && JsonDoc::parse(got.body).root().boolean("authRequired"))),
                  std::string(ip) + " " + method + " " + path + " -> " + std::to_string(got.status));
        }
        const auto page = from(ip, "GET", "/");
        check(page.status == 200 && page.body.find("<script") != std::string::npos && page.body.find("__trInitialStatus") == std::string::npos,
              "the page has no status in it");
        check(from(ip, "GET", "/display/1").body.find("__trInitialStatus") == std::string::npos, "nor has the page of a display");
        const auto device = from(ip, "GET", "/api/device");
        check(device.status == 200 && device.str("service") == "tailremote" && device.body.find("\"lan\"") == std::string::npos &&
              device.body.find("\"viewing\"") == std::string::npos, "only the name of this computer");
    }
    // The answer comes before the file does.
    check(from(kNew, "POST", "/api/files/upload", {}, {{"Content-Length", "1000000"}}).status == 401, "no upload is started");
    check(from(kUnknown, "POST", "/api/ask", "{}").status == 401, "an unknown address cannot ask");
    check(request(port, "POST", "/api/ask", {{"Host", kHost}, {"X-Forwarded-For", kNew}, {"Origin", "https://other.example"}}, "{}").status == 403,
          "another site cannot ask");
    check(from(kNew, "POST", "/api/ask", std::string(5000, ' ')).status == 413, "a question is small");

    // No, and the wait after it.
    auto asked = from(kNew, "POST", "/api/ask", "{}");
    check(asked.status == 200 && asked.str("id").size() == 32 && asked.str("number").size() == 2, "the question");
    check(local("GET", "/").body.find("\"asking\":1") != std::string::npos, "this computer sees that somebody asks");
    auto poll = [&](const char* ip, const std::string& id) { return from(ip, "POST", "/api/ask", "{\"id\":\"" + id + "\"}"); };
    check(JsonDoc::parse(poll(kNew, asked.str("id")).body).root().boolean("waiting"), "nobody answered yet");
    check(local("POST", "/api/devices", "{\"refuse\":\"" + asked.str("id") + "\"}").status == 200, "no");
    check(poll(kNew, asked.str("id")).status == 403, "the device hears the no");
    const auto early = from(kNew, "POST", "/api/ask", "{}");
    check(early.status == 429 && early.headers.find("Retry-After: ") != std::string::npos, "and waits before it asks again");
    check(from(kNew, "GET", "/api/control-state").status == 401, "still outside");

    // Yes, given by another device.
    setTailnet({peer("nPhone", kPhone, "phone", "phone.ts.net"), peer("nLate", kNew, "late", "late.ts.net")});
    age(61);
    asked = from(kNew, "POST", "/api/ask", "{}");
    check(asked.status == 200, "another device at the same address is another device");
    const auto list = from(kPhone, "POST", "/api/devices", "{\"allow\":\"" + asked.str("id") + "\"}");
    check(list.status == 200 && list.body.find("\"late\"") != std::string::npos && list.body.find("\"here\":true") != std::string::npos, "yes");
    check(from(kNew, "GET", "/api/control-state").status == 200 && from(kNew, "GET", "/api/devices").status == 200, "the device is in");
    check(from(kPhone, "POST", "/api/devices", R"({"remove":"nPhone"})").status == 400, "a device cannot remove itself");

    // Removing ends the session, and only that one.
    {
        std::lock_guard lock(state.mutex);
        state.sessions.emplace("late", Active{kNew, "", {}, false, nullptr, "nLate"});
        state.sessions.emplace("phone", Active{kPhone, "", {}, false, nullptr, "nPhone"});
        state.sessions.emplace("direct", Active{"100.64.0.60", "", {}, true, nullptr, ""});
    }
    auto has = [&](const char* id) { std::lock_guard lock(state.mutex); return state.sessions.contains(id); };
    check(local("POST", "/api/devices", R"({"remove":"nLate"})").status == 200 && !has("late") && has("phone") && has("direct"), "remove");
    check(from(kNew, "GET", "/api/control-state").status == 401, "the removed device is outside");

    // Off: as before. On again: nobody new, and who is not in the list goes.
    check(local("POST", "/api/devices", R"({"on":false})").status == 200 && from(kNew, "GET", "/api/control-state").status == 200, "off");
    check(from(kUnknown, "GET", "/").status == 403, "off: an unknown address is refused as before");
    {
        std::lock_guard lock(state.mutex);
        state.sessions.emplace("late", Active{kNew, "", {}, false, nullptr, "nLate"});
    }
    check(local("POST", "/api/devices", R"({"on":true})").status == 200 && !has("late") && has("phone") && has("direct"), "on again");
    check(from(kNew, "GET", "/api/control-state").status == 401, "on again allows nobody new");

    // The address of a device that was allowed, now with another one behind it.
    setTailnet({peer("nStranger", kPhone, "phone", "phone-1.ts.net")});
    age(30);
    check(from(kPhone, "GET", "/api/control-state").status == 200, "a young list decides");
    age(61);
    check(from(kPhone, "GET", "/api/control-state").status == 401, "an old one is read again first");
    readable = false;
    age(61);
    check(from(kPhone, "GET", "/api/control-state").status == 401, "the old list decides when reading fails");
    readable = true;
    setTailnet({peer("nPhone", kPhone, "phone", "phone.ts.net")});
    age(61);
    reads = 0;
    std::vector<std::thread> crowd;
    std::atomic<int> refused{0};
    for (int i = 0; i < 8; ++i) crowd.emplace_back([&] { if (from(kUnknown, "GET", "/api/control-state").status == 401) ++refused; });
    for (auto& one : crowd) one.join();
    check(reads == 1 && refused == 8, "many unknown requests read the list once");

    // This computer through its own address, Direct and local requests: as before.
    {
        std::lock_guard lock(state.mutex);
        state.sessions.clear(); // the status asks each for its state, and these have none
    }
    check(from("100.64.0.10", "GET", "/api/device").body.find("\"lan\"") != std::string::npos &&
          from("100.64.0.10", "GET", "/").body.find("\"asking\"") == std::string::npos &&
          from("100.64.0.10", "GET", "/api/devices").status == 403 && from("100.64.0.10", "POST", "/api/ask", "{}").status == 403,
          "this computer through its own address");
    state.devices.load("{broken", false);
    check(from(kPhone, "GET", "/api/control-state").status == 401, "a broken file allows nobody");
    const Headers cookie = {{"Host", "127.0.0.1:" + std::to_string(directPort)}, {"Cookie", "tr_direct=A3K9M7"}};
    check(request(directPort, "GET", "/api/control-state", cookie).status == 200, "Direct is not touched");
    check(request(directPort, "GET", "/api/devices", cookie).status == 403, "Direct does not see the list");
    check(local("GET", "/api/control-state").status == 200, "nor are local requests");
    asked = from(kPhone, "POST", "/api/ask", "{}");
    check(local("POST", "/api/devices", "{\"allow\":\"" + asked.str("id") + "\"}").status == 200 &&
          from(kPhone, "GET", "/api/control-state").status == 200, "and set a broken file right");

    // One device at a time. `test` keeps the offers from asking the other desktop over the network; they end at the
    // missing sdp, after the place was given to them.
    check(local("POST", "/api/devices", R"({"on":false})").status == 200, "the rule does not need the switch");
    setTailnet({peer("nPhone", kPhone, "phone", "phone.ts.net"), peer("nLate", kNew, "late", "late.ts.net")});
    age(61);
    check(from(kNew, "GET", "/api/control-state").status == 200, "the second device");
    Display screen;
    screen.id = "d1";
    screen.bounds = {0, 0, 1280, 720};
    state.available = [&] { return std::vector<Display>{screen}; };
    state.test = true;
    http::Server offers, directOffers;
    const int offerPort = offers.bind_to_any_port("127.0.0.1"), directOfferPort = directOffers.bind_to_any_port("127.0.0.1");
    if (offerPort <= 0 || directOfferPort <= 0) return 1;
    registerSessionRoutes(offers, false, state);
    registerSessionRoutes(directOffers, true, state);
    std::thread offerWorker([&] { offers.listen_after_bind(); }), directOfferWorker([&] { directOffers.listen_after_bind(); });
    auto use = [&](const char* key, const char* owner, const char* user, const char* name) {
        auto session = std::make_shared<Session>(state.rtc, screen, 60, 25000000);
        std::lock_guard lock(state.mutex);
        state.sessions.emplace(key, Active{owner, "page", {}, false, session, "", user, name});
    };
    auto offer = [&](const char* ip, const std::string& more = {}) {
        return request(offerPort, "POST", "/api/offer", {{"Host", kHost}, {"X-Forwarded-For", ip}},
                       R"({"fps":60,"displayID":"d1")" + more + "}");
    };
    auto went = [](const Answer& got) { return got.status == 400 && got.str("error") == "Missing sdp"; };
    check(went(offer(kPhone)), "a free computer");
    use("phone", kPhone, "nPhone", "phone");
    check(went(offer(kPhone)) && has("phone"), "a second session of the same device");
    for (const char* more : {"", R"(,"takeOver":"true")", R"(,"takeOver":1)", R"(,"takeOver":false)", R"(,"clientId":"page")"}) {
        const auto got = offer(kNew, more);
        check(got.status == 409 && got.str("code") == "in-use" && got.str("by") == "phone" &&
                  got.str("error") == "Another device is using this computer." && has("phone"), std::string("in use") + more);
    }
    check(went(offer(kNew, R"(,"takeOver":true)")) && !has("phone"), "taken over");
    use("late", kNew, "nLate", "late");
    check(offer(kPhone).str("by") == "late", "the one before does not take it back by itself");
    if (!resolveDirectHostIP("", "127.0.0.1").empty()) { // needs a network to be direct on
        auto directOffer = [&](const std::string& more = {}) {
            return request(directOfferPort, "POST", "/api/offer", cookie, R"({"fps":60,"displayID":"d1")" + more + "}");
        };
        check(directOffer().status == 409 && directOffer().str("by") == "late", "Direct waits too");
        check(went(directOffer(R"(,"takeOver":true)")) && !has("late"), "and can take over");
        use("direct", "100.64.0.60", "direct 100.64.0.60", "");
        const auto got = directOffer();
        check(got.status == 409 && got.body.find("\"by\"") == std::string::npos, "nobody knows the name of a Direct device");
    }
    offers.stop();
    directOffers.stop();
    offerWorker.join();
    directOfferWorker.join();
    {
        std::lock_guard lock(state.mutex);
        state.sessions.clear();
    }

    server.stop();
    direct.stop();
    worker.join();
    directWorker.join();
    DeleteFileW(fs::join(dir, L"index.html").c_str());
    RemoveDirectoryW(dir.c_str());
    if (!failures) std::puts("test_device_gate: PASS");
    return failures ? 1 : 0;
}
