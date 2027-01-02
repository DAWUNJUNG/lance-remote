#include "../host/Devices.h"

#include <cstdio>
#include <cstdlib>
#include <string>
#include <vector>

using namespace tv;

static int g_checks = 0;

#define CHECK(cond)                                                              \
    do {                                                                         \
        ++g_checks;                                                              \
        if (!(cond)) {                                                           \
            std::fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond); \
            std::exit(1);                                                        \
        }                                                                        \
    } while (0)

namespace {
const DeviceNode kPhone{"nPhone", "phone", true}, kLaptop{"nLaptop", "laptop", false}, kNew{"nNew", "new tablet", true};

// A store whose file, clocks and random digits belong to the test.
struct Fixture {
    Devices list;
    std::string file;
    bool diskFull = false;
    int saves = 0, draws = 0;
    Devices::Clock::time_point now{};
    Fixture() {
        list.save = [this](const std::string& text) {
            if (diskFull) return false;
            file = text;
            ++saves;
            return true;
        };
        list.random = [this] {
            // The same "random" number each time, so that two questions would share it.
            char id[65];
            std::snprintf(id, sizeof(id), "%032x%032x", ++draws, 7);
            return std::string(id);
        };
        list.now = [this] { return now; };
        list.unixNow = [] { return int64_t{1798830000}; };
    }
    void wait(int seconds) { now += std::chrono::seconds(seconds); }
    struct Answer { int status; JsonDoc body; int retryAfter; };
    Answer ask(const DeviceNode& who, const std::string& body = "{}") {
        auto doc = MutJsonDoc::object();
        int retryAfter = 0;
        const int status = list.ask(who, JsonDoc::parse(body).root(), doc.root(), retryAfter);
        return {status, JsonDoc::parse(doc.dump()), retryAfter};
    }
    std::string question(const DeviceNode& who) { return ask(who).body.root().str("id"); }
    Answer poll(const DeviceNode& who, const std::string& id) { return ask(who, R"({"id":")" + id + "\"}"); }
    int change(const std::string& body, const std::string& self = {}) {
        std::string error, removed;
        const int status = list.change(JsonDoc::parse(body).root(), self, removed, error);
        CHECK((status == 200) == error.empty());
        return status;
    }
    JsonDoc view(const std::vector<DeviceNode>& nodes = {}, const std::string& here = {}) {
        auto doc = MutJsonDoc::object();
        list.write(doc.root(), nodes, here);
        return JsonDoc::parse(doc.dump());
    }
    JsonDoc saved() { return JsonDoc::parse(file); }
};

JsonVal at(JsonVal array, size_t index) {
    JsonVal out;
    size_t i = 0;
    array.forEachArray([&](JsonVal item) { if (i++ == index) out = item; });
    return out;
}

void firstStart() {
    Fixture f;
    f.list.load("", true);
    CHECK(!f.list.ready() && f.list.on() && !f.list.allows("nPhone"));
    CHECK(f.change(R"({"on":false})") == 409);
    f.list.seed({kPhone, kLaptop, {"", "without an ID", true}});
    CHECK(f.list.ready() && f.list.allows("nPhone") && f.list.allows("nLaptop"));
    CHECK(!f.list.allows("nNew") && !f.list.allows(""));
    CHECK(f.saved().root().boolean("on") && f.saved()["allowed"].size() == 2 && f.saved()["log"].size() == 0);
    CHECK(at(f.saved()["allowed"], 0).str("id") == "nPhone" && at(f.saved()["allowed"], 0).str("name") == "phone" &&
          at(f.saved()["allowed"], 0).i64("since") == 1798830000);

    // A device that joins later is not added by the next reading.
    f.list.seed({kPhone, kLaptop, kNew});
    CHECK(!f.list.allows("nNew") && f.saves == 1);

    Fixture again;
    again.list.load(f.file, false);
    CHECK(again.list.ready() && again.list.allows("nPhone") && !again.list.allows("nNew"));

    // More devices than fit: those that are on come first.
    Fixture big;
    big.list.load("", true);
    std::vector<DeviceNode> many;
    for (int i = 0; i < 300; ++i) many.push_back({"n" + std::to_string(i), "pc", i >= 290});
    big.list.seed(many);
    CHECK(big.saved()["allowed"].size() == 256 && big.list.allows("n299") && !big.list.allows("n289"));

    // The first list could not be saved: it counts all the same, and is saved with the next reading.
    Fixture full;
    full.diskFull = true;
    full.list.load("", true);
    full.list.seed({kPhone});
    CHECK(full.list.allows("nPhone") && full.file.empty());
    full.diskFull = false;
    full.list.seed({kPhone, kNew});
    CHECK(full.saved()["allowed"].size() == 1 && !full.list.allows("nNew"));
}

void brokenFile() {
    for (const char* text : {"", "{", "[]", "{}", R"({"on":1,"allowed":[],"log":[]})", R"({"on":false,"allowed":{},"log":[]})",
                             R"({"on":false,"allowed":[{"name":"phone"}],"log":[]})", R"({"on":false,"allowed":["nPhone"],"log":[]})",
                             R"({"on":false,"allowed":[]})"}) {
        Fixture f;
        f.list.load(text, false);
        CHECK(f.list.ready() && f.list.on() && !f.list.allows("nPhone"));
        f.list.seed({kPhone});
        CHECK(!f.list.allows("nPhone") && f.saves == 0); // what is left of the file stays
        CHECK(f.change(R"({"allow":")" + f.question(kPhone) + "\"}") == 200);
        CHECK(f.list.allows("nPhone") && f.saved()["allowed"].size() == 1);
    }
    std::string many = R"({"on":true,"allowed":[)";
    for (int i = 0; i < 257; ++i) many += (i ? "," : "") + std::string(R"({"id":"n)") + std::to_string(i) + "\"}";
    Fixture f;
    f.list.load(many + R"(],"log":[]})", false);
    CHECK(!f.list.allows("n0"));
}

void askAndAllow() {
    Fixture f;
    f.list.load("", true);
    f.list.seed({kPhone});
    CHECK(f.ask(kPhone).status == 200 && !f.ask(kPhone).body.root().boolean("waiting", true));
    auto asked = f.ask(kNew);
    const auto id = asked.body.root().str("id"), number = asked.body.root().str("number");
    CHECK(asked.status == 200 && id.size() == 32 && id.find_first_not_of("0123456789abcdef") == std::string::npos);
    CHECK(number.size() == 2 && number >= "10" && number <= "99" && f.list.asking() == 1);
    CHECK(f.poll(kNew, id).status == 200 && f.poll(kNew, id).body.root().boolean("waiting"));
    // The question belongs to the device that asked it.
    CHECK(f.poll(kLaptop, id).status == 410 && f.poll(kLaptop, id).body.root().str("code") == "unanswered");

    auto view = f.view({kNew, kPhone}, "nPhone");
    CHECK(at(view["asking"], 0).str("id") == id && at(view["asking"], 0).str("name") == "new tablet" &&
          at(view["asking"], 0).str("number") == number && at(view["asking"], 0).i64("left") == 120);
    CHECK(f.change(R"({"allow":")" + id + "\"}") == 200);
    CHECK(f.list.allows("nNew") && f.list.asking() == 0);
    CHECK(f.poll(kNew, id).status == 200 && !f.poll(kNew, id).body.root().boolean("waiting", true));
    CHECK(f.change(R"({"allow":")" + id + "\"}") == 404);
    CHECK(at(f.saved()["log"], 0).str("what") == "allowed" && at(f.saved()["log"], 0).str("id") == "nNew");

    for (const char* bad : {"[]", "null", R"({"id":5})", R"({"id":"a","x":1})", R"({"x":1})"}) CHECK(f.ask(kLaptop, bad).status == 400);
    CHECK(f.list.asking() == 0);
    f.list.random = [] { return std::string{}; };
    CHECK(f.ask(kLaptop).status == 500 && f.list.asking() == 0);
}

void refuse() {
    Fixture f;
    f.list.load("", true);
    f.list.seed({kPhone});
    const auto id = f.question(kNew);
    CHECK(f.change(R"({"refuse":")" + id + "\"}") == 200 && f.list.asking() == 0);
    CHECK(f.poll(kNew, id).status == 403 && f.poll(kNew, id).body.root().str("code") == "refused" &&
          f.poll(kNew, id).body.root().str("error") == "The other person said no.");
    CHECK(f.change(R"({"allow":")" + id + "\"}") == 404 && f.change(R"({"refuse":")" + id + "\"}") == 404);
    f.wait(10);
    CHECK(f.ask(kNew).status == 429 && f.ask(kNew).retryAfter == 50);
    CHECK(f.ask(kLaptop).status == 200); // the others may ask
    f.wait(50);
    CHECK(f.ask(kNew).status == 200);
    CHECK(f.saved()["log"].size() == 1 && at(f.saved()["log"], 0).str("what") == "refused");
}

void questionsEnd() {
    Fixture f;
    f.list.load("", true);
    f.list.seed({kPhone});
    auto id = f.question(kNew);
    f.wait(119);
    CHECK(f.poll(kNew, id).status == 200 && at(f.view()["asking"], 0).i64("left") == 1);
    f.wait(1);
    CHECK(f.poll(kNew, id).status == 410 && f.poll(kNew, id).body.root().str("error") == "Nobody answered.");
    CHECK(f.list.asking() == 0 && f.change(R"({"allow":")" + id + "\"}") == 404 && !f.list.allows("nNew"));

    // Asking again replaces the question of the same device.
    id = f.question(kNew);
    const auto next = f.question(kNew);
    CHECK(f.list.asking() == 1 && f.poll(kNew, id).status == 410 && f.poll(kNew, next).status == 200);

    // The ninth question ends the oldest one, and no two show the same number.
    for (int i = 0; i < 8; ++i) f.question({"q" + std::to_string(i), "pc", true});
    CHECK(f.list.asking() == 8 && f.poll(kNew, next).status == 410);
    std::vector<std::string> numbers;
    const auto view = f.view();
    view["asking"].forEachArray([&](JsonVal q) {
        for (const auto& seen : numbers) CHECK(seen != q.str("number"));
        numbers.push_back(q.str("number"));
    });
    CHECK(numbers.size() == 8);
}

void removeAndSwitch() {
    Fixture f;
    f.list.load("", true);
    f.list.seed({kPhone, kLaptop});
    std::string error, removed;
    CHECK(f.list.change(JsonDoc::parse(R"({"remove":"nLaptop"})").root(), "nPhone", removed, error) == 200);
    CHECK(removed == "nLaptop" && !f.list.allows("nLaptop") && f.saved()["allowed"].size() == 1);
    CHECK(at(f.saved()["log"], 0).str("what") == "removed" && at(f.saved()["log"], 0).str("name") == "laptop");
    CHECK(f.change(R"({"remove":"nLaptop"})") == 404 && f.change(R"({"remove":"nPhone"})", "nPhone") == 400);
    CHECK(f.list.allows("nPhone"));

    CHECK(f.change(R"({"on":false})") == 200 && !f.list.on() && f.list.allows("nNew") && !f.saved().root().boolean("on", true));
    CHECK(f.list.allows("")== false); // nobody without a known ID, whatever the switch says
    CHECK(!f.ask(kNew).body.root().boolean("waiting", true) && f.list.asking() == 0);
    CHECK(f.change(R"({"on":true})") == 200 && !f.list.allows("nNew") && f.saved()["allowed"].size() == 1);

    for (const char* bad : {"[]", "{}", R"({"on":1})", R"({"on":true,"remove":"nPhone"})", R"({"allow":1})", R"({"other":"x"})"})
        CHECK(f.change(bad) == 400);
}

void diskFull() {
    Fixture f;
    f.list.load("", true);
    f.list.seed({kPhone, kLaptop});
    const auto id = f.question(kNew);
    f.diskFull = true;
    // What lets somebody in is undone, what shuts somebody out stays.
    CHECK(f.change(R"({"allow":")" + id + "\"}") == 500 && !f.list.allows("nNew") && f.list.asking() == 1);
    CHECK(f.change(R"({"on":false})") == 500 && f.list.on());
    CHECK(f.change(R"({"remove":"nLaptop"})") == 500 && !f.list.allows("nLaptop"));
    CHECK(f.change(R"({"refuse":")" + id + "\"}") == 500 && f.poll(kNew, id).status == 403);
    f.diskFull = false;
    f.list.seed({});
    CHECK(f.saved()["allowed"].size() == 1 && f.saved()["log"].size() == 2);
}

void limits() {
    Fixture f;
    std::string many = R"({"on":true,"allowed":[)";
    for (int i = 0; i < 256; ++i) many += (i ? "," : "") + std::string(R"({"id":"n)") + std::to_string(i) + "\"}";
    f.list.load(many + R"(],"log":[]})", false);
    CHECK(f.list.allows("n255"));
    CHECK(f.change(R"({"allow":")" + f.question(kNew) + "\"}") == 409 && !f.list.allows("nNew"));

    for (int i = 0; i < 250; ++i) f.list.connected({"n1", "pc " + std::to_string(i), true});
    CHECK(f.saved()["log"].size() == 200);
    CHECK(at(f.saved()["log"], 199).str("name") == "pc 249" && at(f.saved()["log"], 199).str("what") == "connected");
    CHECK(f.view()["log"].size() == 50 && at(f.view()["log"], 0).str("name") == "pc 249");
}

void names() {
    Fixture f;
    f.list.load("", true);
    std::string longName;
    for (int i = 0; i < 80; ++i) longName += "한";
    f.list.seed({{"a", "a\nb\x7f\x1b[2J", true}, {"b", longName, true}, {"c", " \t ", true}, {"d", "x\xE2\x80\xAEy\xC2\x85z", true},
                 {"e", "ok\xFF\xC3", true}, {"g", "휴대폰 📱", true}});
    auto name = [&](size_t i) { return at(f.saved()["allowed"], i).str("name"); };
    CHECK(name(0) == "ab[2J" && name(1) == longName.substr(0, 64 * 3) && name(2) == "c");
    CHECK(name(3) == "xyz" && name(4) == "ok" && name(5) == "휴대폰 📱");

    // Names and states are those Tailscale gives now.
    auto view = f.view({{"a", "renamed", true}}, "a");
    CHECK(at(view["allowed"], 0).str("name") == "renamed" && at(view["allowed"], 0).boolean("online") &&
          at(view["allowed"], 0).boolean("here"));
    CHECK(at(view["allowed"], 2).str("name") == "c" && !at(view["allowed"], 2).boolean("online", true) &&
          !at(view["allowed"], 2).boolean("here", true));
}
} // namespace

int main() {
    firstStart();
    brokenFile();
    askAndAllow();
    refuse();
    questionsEnd();
    removeAndSwitch();
    diskFull();
    limits();
    names();
    std::printf("test_devices: PASS (%d checks)\n", g_checks);
    return 0;
}
