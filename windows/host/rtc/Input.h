#pragma once
#include "input/Stylus.h"
#include <windows.h>
#include <cstdint>
#include <mutex>
#include <string_view>

namespace tv {
class Input {
public:
    using InputSink = void (*)(void* ctx, UINT count, const INPUT* events);
    using PenSink = Stylus::PenSink;

    explicit Input(RECT bounds, InputSink sink = nullptr, void* sinkCtx = nullptr,
                   PenSink penSink = nullptr, void* penSinkCtx = nullptr)
        : bounds_(bounds), sink_(sink), sinkCtx_(sinkCtx), stylus_(penSink, penSinkCtx) {
        std::lock_guard lock(mutex_);
        next_ = inputs_;
        inputs_ = this;
    }
    ~Input() {
        std::lock_guard lock(mutex_);
        Input** at = &inputs_;
        while (*at != this) at = &(*at)->next_;
        *at = next_;
    }
    Input(const Input&) = delete;
    Input& operator=(const Input&) = delete;
    RECT bounds() { std::lock_guard lock(mutex_); return bounds_; }
    void setBounds(RECT bounds);
    void setStylusTimeoutMs(DWORD timeoutMs) {
        std::lock_guard lock(mutex_);
        stylus_.setInactivityTimeoutMs(timeoutMs);
    }
    void receiveBinary(const uint8_t* data, size_t len);
    void release();
    /// release(), but modifiers the viewer still holds go down again with its next key, click or wheel turn.
    void releaseSilent();
    void close();
private:
    void sendInputs(UINT count, INPUT* events);
    void mouse(DWORD flags, LONG x = 0, LONG y = 0, DWORD data = 0);
    void mouseButton(uint8_t button, bool down);
    void sendKey(uint8_t encoded, bool up);
    bool isKeyHeld(uint8_t encoded) const;
    void liftKey(uint8_t encoded);
    void releaseMagnifyCtrl();
    void pressKey(uint8_t encoded);
    void handleKey(std::string_view code, bool down, uint8_t mods);
    void restoreModifiers(uint8_t mods);
    void handleWheel(double dxRaw, double dyRaw);
    void handleMagnify(uint8_t phase, bool hasPos, double x, double y, double amount);
    void releaseLocked();

    RECT bounds_;
    InputSink sink_ = nullptr;
    void* sinkCtx_ = nullptr;
    // Windows has one keyboard and one mouse for all sessions: what another one holds stays down.
    inline static std::mutex mutex_;
    inline static Input* inputs_ = nullptr;
    Input* next_ = nullptr;
    uint64_t keys_[4]{};
    uint8_t silenced_ = 0; // bits of kModifiers
    uint8_t buttons_ = 0;
    uint32_t lastPointerSeq_ = 0;
    bool hasPointerSeq_ = false;
    bool closed_ = false;
    double wheelX_ = 0.0;
    double wheelY_ = 0.0;
    bool magnifyActive_ = false;
    bool magnifySynthCtrl_ = false;
    double magnifyAccum_ = 0.0;
    Stylus stylus_;
};
}
