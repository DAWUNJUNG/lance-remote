#include "Devices.h"
#include <algorithm>
#include <cstddef>

namespace tv {
namespace {
constexpr size_t kMaxAllowed = 256, kMaxLog = 200, kShownLog = 50, kMaxName = 64;
constexpr ptrdiff_t kMaxQuestions = 8;
constexpr int64_t kReconnect = 600; // seconds
constexpr auto kQuestionLife = std::chrono::seconds(120), kAfterNo = std::chrono::seconds(60);

int secondsLeft(Devices::Clock::duration left) {
    return static_cast<int>(std::chrono::ceil<std::chrono::seconds>(left).count());
}

// The name is the other device's own choice and is shown to the person who decides, so nothing in it may
// hide or reorder text: no control characters, line separators or direction marks.
bool showable(uint32_t c) {
    return c >= 0x20 && !(c >= 0x7F && c < 0xA0) && c != 0x061C && !(c >= 0x200B && c <= 0x200F && c != 0x200D) &&
           !(c >= 0x2028 && c <= 0x202E) && !(c >= 0x2060 && c <= 0x206F) && c != 0xFEFF;
}

std::string cleanName(std::string_view raw, std::string_view id) {
    std::string out;
    size_t count = 0;
    for (size_t i = 0; i < raw.size() && count < kMaxName;) {
        const auto lead = static_cast<unsigned char>(raw[i]);
        const size_t size = lead < 0x80 ? 1 : lead >= 0xC2 && lead < 0xE0 ? 2 : lead >= 0xE0 && lead < 0xF0 ? 3 : lead >= 0xF0 && lead < 0xF5 ? 4 : 0;
        if (!size || i + size > raw.size()) { ++i; continue; }
        uint32_t c = size == 1 ? lead : lead & (0x7Fu >> size);
        bool valid = true;
        for (size_t k = 1; k < size; ++k) {
            const auto next = static_cast<unsigned char>(raw[i + k]);
            valid = valid && (next & 0xC0) == 0x80;
            c = (c << 6) | (next & 0x3Fu);
        }
        valid = valid && (size < 3 || c >= (size == 3 ? 0x800u : 0x10000u)) && c < 0x110000 && !(c >= 0xD800 && c < 0xE000);
        if (!valid) { ++i; continue; }
        if (showable(c)) { out.append(raw.substr(i, size)); ++count; }
        i += size;
    }
    const auto first = out.find_first_not_of(' ');
    if (first == std::string::npos) return std::string(id.substr(0, kMaxName));
    return out.substr(first, out.find_last_not_of(' ') - first + 1);
}

const DeviceNode* findNode(const std::vector<DeviceNode>& nodes, std::string_view id) {
    for (const auto& node : nodes) if (node.id == id) return &node;
    return nullptr;
}
} // namespace

void Devices::load(std::string_view text, bool missing) {
    std::lock_guard lock(mutex_);
    allowed_.clear();
    log_.clear();
    on_ = true;
    ready_ = !missing;
    if (missing) return;
    const auto doc = JsonDoc::parse(text);
    bool valid = doc["on"].isBool() && doc["allowed"].isArray() && doc["allowed"].size() <= kMaxAllowed && doc["log"].isArray();
    std::vector<Allowed> allowed;
    std::vector<Entry> log;
    doc["allowed"].forEachArray([&](JsonVal item) {
        auto id = item.str("id");
        valid = valid && !id.empty();
        auto name = cleanName(item.str("name"), id);
        allowed.push_back({std::move(id), std::move(name), item.i64("since")});
    });
    doc["log"].forEachArray([&](JsonVal item) {
        auto id = item.str("id");
        auto name = cleanName(item.str("name"), id);
        log.push_back({item.i64("at"), std::move(id), std::move(name), item.str("what")});
    });
    if (!valid) return;
    if (log.size() > kMaxLog) log.erase(log.begin(), log.end() - kMaxLog);
    on_ = doc.root().boolean("on");
    allowed_ = std::move(allowed);
    log_ = std::move(log);
}

void Devices::seed(std::vector<DeviceNode> nodes) {
    std::lock_guard lock(mutex_);
    if (ready_) {
        if (unsaved_) saveLocked();
        return;
    }
    for (const bool online : {true, false}) { // if they do not all fit, those that are on are in
        for (const auto& node : nodes)
            if (node.online == online && !node.id.empty() && allowed_.size() < kMaxAllowed)
                allowed_.push_back({node.id, cleanName(node.name, node.id), unixNow()});
    }
    ready_ = true;
    saveLocked();
}

bool Devices::ready() const {
    std::lock_guard lock(mutex_);
    return ready_;
}

bool Devices::on() const {
    std::lock_guard lock(mutex_);
    return on_;
}

bool Devices::allowsLocked(std::string_view id) const {
    return ready_ && !id.empty() && (!on_ || std::any_of(allowed_.begin(), allowed_.end(), [&](const auto& a) { return a.id == id; }));
}

bool Devices::allows(std::string_view id) const {
    std::lock_guard lock(mutex_);
    return allowsLocked(id);
}

bool Devices::openLocked(const Question& question) const {
    return !question.refused && now() - question.at < kQuestionLife;
}

int Devices::asking() const {
    std::lock_guard lock(mutex_);
    return static_cast<int>(std::count_if(questions_.begin(), questions_.end(), [&](const auto& q) { return openLocked(q); }));
}

void Devices::dropEndedLocked() {
    std::erase_if(questions_, [&](const auto& q) { return q.refused ? now() - q.at >= kAfterNo : !openLocked(q); });
}

int Devices::ask(const DeviceNode& who, JsonVal body, MutJsonVal out, int& retryAfter) {
    const auto answer = [&](int status, const char* error, const char* code = nullptr) {
        out.set("error", error);
        if (code) out.set("code", code);
        return status;
    };
    if (!body.isObject() || body.size() > 1 || (body.size() == 1 && !body["id"].isString())) return answer(400, "Invalid request.");
    std::lock_guard lock(mutex_);
    if (allowsLocked(who.id)) {
        out.set("waiting", false);
        return 200;
    }
    dropEndedLocked();
    auto own = std::find_if(questions_.begin(), questions_.end(), [&](const auto& q) { return q.device == who.id; });
    if (body.size() == 1) {
        if (own == questions_.end() || own->id != body.str("id")) return answer(410, "Nobody answered.", "unanswered");
        if (own->refused) return answer(403, "The other person said no.", "refused");
        out.set("waiting", true);
        return 200;
    }
    if (own != questions_.end() && own->refused) {
        retryAfter = secondsLeft(kAfterNo - (now() - own->at));
        return answer(429, "The other person said no. Try again in a minute.", "refused");
    }
    const auto digits = random ? random() : std::string{};
    if (digits.size() < 40) return answer(500, "Could not ask. Try again.");
    if (own != questions_.end()) questions_.erase(own);
    const auto open = [](const auto& q) { return !q.refused; };
    if (std::count_if(questions_.begin(), questions_.end(), open) >= kMaxQuestions) // the first one is the oldest
        questions_.erase(std::find_if(questions_.begin(), questions_.end(), open));
    int number = 0;
    for (char c : std::string_view(digits).substr(32, 8)) number = (number * 16 + (c <= '9' ? c - '0' : c - 'a' + 10)) % 90;
    // The person compares the number on both screens, so no two open questions show the same one.
    while (std::any_of(questions_.begin(), questions_.end(), [&](const auto& q) { return !q.refused && q.number == number + 10; }))
        number = (number + 1) % 90;
    questions_.push_back({digits.substr(0, 32), who.id, cleanName(who.name, who.id), number + 10, false, now()});
    out.set("id", questions_.back().id).set("number", std::to_string(number + 10));
    return 200;
}

int Devices::change(JsonVal body, std::string_view self, std::string& removed, std::string& error) {
    const auto fail = [&](int status, const char* message) {
        error = message;
        return status;
    };
    if (!body.isObject() || body.size() != 1) return fail(400, "Invalid request.");
    std::lock_guard lock(mutex_);
    dropEndedLocked();
    if (body["allow"].isString() || body["refuse"].isString()) {
        const bool allow = body["allow"].isString();
        const auto id = body.str(allow ? "allow" : "refuse");
        const auto question = std::find_if(questions_.begin(), questions_.end(), [&](const auto& q) { return !q.refused && q.id == id; });
        if (question == questions_.end()) return fail(404, "This question is over.");
        if (!allow) {
            question->refused = true;
            question->at = now();
            logLocked(question->device, question->name, "refused");
        } else {
            if (allowed_.size() >= kMaxAllowed) return fail(409, "Too many devices. Remove one first.");
            const auto before = log_;
            allowed_.push_back({question->device, question->name, unixNow()});
            logLocked(question->device, question->name, "allowed");
            if (!saveLocked()) { // nobody gets in who would be a stranger again after the next start
                allowed_.pop_back();
                log_ = before;
                return fail(500, "Could not save the list of devices.");
            }
            questions_.erase(question);
            return 200;
        }
    } else if (body["remove"].isString()) {
        const auto id = body.str("remove");
        if (!self.empty() && id == self) return fail(400, "A device cannot remove itself.");
        const auto entry = std::find_if(allowed_.begin(), allowed_.end(), [&](const auto& a) { return a.id == id; });
        if (entry == allowed_.end()) return fail(404, "This device is not in the list.");
        logLocked(id, entry->name, "removed");
        std::erase_if(allowed_, [&](const auto& a) { return a.id == id; });
        removed = id;
    } else if (body["on"].isBool()) {
        if (!ready_) return fail(409, "The list of devices is not ready yet.");
        const bool before = on_;
        on_ = body.boolean("on");
        if (!on_ && !saveLocked()) {
            on_ = before;
            return fail(500, "Could not save the list of devices.");
        }
        if (!on_) return 200;
    } else {
        return fail(400, "Invalid request.");
    }
    // What shuts somebody out counts at once, and is saved with the next reading of the peers if it could not be now.
    return saveLocked() ? 200 : fail(500, "Could not save the list of devices.");
}

void Devices::write(MutJsonVal out, const std::vector<DeviceNode>& nodes, std::string_view here) const {
    std::lock_guard lock(mutex_);
    const auto nameOf = [&](const std::string& id, const std::string& known) {
        const auto* node = findNode(nodes, id);
        return node ? cleanName(node->name, id) : known;
    };
    out.set("on", on_);
    auto allowed = out.addArr("allowed");
    for (const auto& a : allowed_) {
        const auto* node = findNode(nodes, a.id);
        allowed.pushObj().set("id", a.id).set("name", nameOf(a.id, a.name)).set("since", a.since)
            .set("online", node && node->online).set("here", a.id == here);
    }
    auto asking = out.addArr("asking");
    for (const auto& q : questions_)
        if (openLocked(q))
            asking.pushObj().set("id", q.id).set("name", nameOf(q.device, q.name)).set("number", std::to_string(q.number))
                .set("left", secondsLeft(kQuestionLife - (now() - q.at)));
    auto log = out.addArr("log");
    for (size_t i = 0; i < log_.size() && i < kShownLog; ++i) {
        const auto& entry = log_[log_.size() - 1 - i];
        log.pushObj().set("at", entry.at).set("id", entry.id).set("name", entry.name).set("what", entry.what);
    }
}

void Devices::connected(const DeviceNode& who) {
    std::lock_guard lock(mutex_);
    // A device that keeps losing its connection must not push everything else out of the log.
    if (!log_.empty() && log_.back().id == who.id && log_.back().what == "connected") {
        const auto passed = unixNow() - log_.back().at;
        if (passed >= 0 && passed < kReconnect) return;
    }
    logLocked(who.id, label(who), "connected");
    saveLocked();
}

std::string Devices::label(const DeviceNode& who) {
    return cleanName(who.name, who.id);
}

void Devices::logLocked(const std::string& id, const std::string& name, const char* what) {
    log_.push_back({unixNow(), id, name, what});
    if (log_.size() > kMaxLog) log_.erase(log_.begin());
}

bool Devices::saveLocked() {
    auto doc = MutJsonDoc::object();
    doc.root().set("on", on_);
    auto allowed = doc.root().addArr("allowed");
    for (const auto& a : allowed_) allowed.pushObj().set("id", a.id).set("name", a.name).set("since", a.since);
    auto log = doc.root().addArr("log");
    for (const auto& e : log_) log.pushObj().set("at", e.at).set("id", e.id).set("name", e.name).set("what", e.what);
    const bool saved = !save || save(doc.dump(true) + "\n");
    unsaved_ = !saved;
    return saved;
}
} // namespace tv
