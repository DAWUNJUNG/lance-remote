#pragma once
#include <windows.h>
#include <functional>
#include <string>

namespace tv {
// "May this new device control this PC?", as /api/devices lists it.
struct DeviceQuestion { std::string id, name, number; };

// The window that asks it beside the tray icon. Everything here belongs to one thread, the one of the tray icon.
// An empty id takes the window away.
void showDeviceQuestion(const DeviceQuestion& question, std::function<void(const std::string& id, bool allow)> answered);
// True for a key that belongs to the window.
bool deviceQuestionMessage(MSG& msg);
} // namespace tv
