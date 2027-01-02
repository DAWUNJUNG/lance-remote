#pragma once
#include "Json.h"
#include <algorithm>
#include <chrono>
#include <cstdint>
#include <ctime>
#include <functional>
#include <mutex>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace tv {
// A device of the tailnet. `id` is Tailscale's node ID, never an address: those are given to others later.
struct DeviceNode {
    std::string id, name;
    bool online = false;
};

// Who may control this computer. What was in the tailnet at the first start may; a device that joins later waits
// until a person says yes. Keeps the list, the open questions and the log, and knows nothing of HTTP or files.
class Devices {
public:
    using Clock = std::chrono::steady_clock;

    // Set before the first use. Without `save` nothing is kept, without `random` nobody can ask.
    std::function<bool(const std::string&)> save;
    std::function<std::string()> random; // 64 hex digits, empty when that failed
    std::function<Clock::time_point()> now = [] { return Clock::now(); };
    std::function<int64_t()> unixNow = [] { return static_cast<int64_t>(std::time(nullptr)); };

    // The text of devices.json. One that is there but makes no sense allows nobody.
    void load(std::string_view text, bool missing);
    // Each list of peers that was read. The first one makes the list when there was no file.
    void seed(std::vector<DeviceNode> nodes);

    bool ready() const;
    bool on() const;
    bool allows(std::string_view id) const;
    int asking() const;

    // Both return the HTTP status and fill in the answer.
    int ask(const DeviceNode& who, JsonVal body, MutJsonVal out, int& retryAfter);
    // `self` is the device that asks for the change, empty for this computer. `removed` loses its sessions whatever the status.
    int change(JsonVal body, std::string_view self, std::string& removed, std::string& error);
    void write(MutJsonVal out, const std::vector<DeviceNode>& nodes, std::string_view here) const;
    void connected(const DeviceNode& who);
    // The name as the list and the log show it, empty when nothing is known of the device.
    static std::string label(const DeviceNode& who);

private:
    struct Allowed { std::string id, name; int64_t since = 0; };
    struct Entry { int64_t at = 0; std::string id, name, what; };
    struct Question { std::string id, device, name; int number = 0; bool refused = false; Clock::time_point at; };

    bool allowsLocked(std::string_view id) const;
    bool openLocked(const Question& question) const;
    void dropEndedLocked();
    void logLocked(const std::string& id, const std::string& name, const char* what);
    bool saveLocked();

    mutable std::mutex mutex_; // the innermost one: nothing else is locked while it is held, but by `save`
    bool ready_ = false, on_ = true, unsaved_ = false;
    std::vector<Allowed> allowed_;
    std::vector<Entry> log_;
    std::vector<Question> questions_;
};

// A computer is used by one device at a time, which may hold several sessions. `sessions` maps to values with a `user`
// and a `session`; the caller holds their lock. One that is over and only waits to be swept away is in nobody's way.
template <class Sessions>
auto otherUser(Sessions& sessions, std::string_view user) {
    return std::find_if(sessions.begin(), sessions.end(), [&](const auto& item) {
        return item.second.user != user && !item.second.session->expired();
    });
}

// Adds a session, unless another device came first and is not to be replaced. What others had goes to `ended`.
template <class Sessions, class Entry, class Ended>
bool publishSession(Sessions& sessions, std::string key, Entry entry, bool takeOver, Ended& ended) {
    if (!takeOver && otherUser(sessions, entry.user) != sessions.end()) return false;
    for (auto it = sessions.begin(); it != sessions.end();) {
        if (it->second.user == entry.user) { ++it; continue; }
        ended.push_back(std::move(it->second.session));
        it = sessions.erase(it);
    }
    sessions.emplace(std::move(key), std::move(entry));
    return true;
}
} // namespace tv
