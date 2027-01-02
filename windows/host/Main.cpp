#include "media/TimerResolution.h"
#include "media/WgcTrayBridge.h"
#include "cli/Cli.h"
#include "DeviceQuestion.h"
#include "Firewall.h"
#include "Host.h"
#include "I18n.h"
#include "Json.h"
#include "OtherBuild.h"
#include "Service.h"
#include "SettingsStore.h"
#include "Tailnet.h"
#include "transfer/Transfer.h"
#include "updater/Updater.h"
#include "VirtualDisplay.h"
#include "WinFs.h"
#include <windows.h>
#include "HttpClient.h"
#include <objbase.h>
#include <shellapi.h>
#include <roapi.h>
#include <algorithm>
#include <memory>
#include <mutex>
#include <thread>
#include <vector>

namespace tv {
int runPanel(HINSTANCE instance, std::wstring_view cmdLine, int show);
}
namespace installer {
int runInstaller(HINSTANCE instance, int show);
}

namespace {
std::atomic_bool quitting = false;
std::atomic_bool quitRequested = false;
HANDLE stopEvent = nullptr;
NOTIFYICONDATAW icon{sizeof(icon)};
constexpr UINT tray = WM_APP + 1;
constexpr UINT msgStartupWarning = WM_APP + 2;
constexpr UINT msgOpenPanel = WM_APP + 3;
constexpr UINT msgDeviceQuestion = WM_APP + 4;
constexpr wchar_t kPanelWindowClass[] = L"TailRemote.NativePanel";
constexpr wchar_t kPanelPortProp[] = L"TailRemote.ApiPort";
UINT taskbarCreatedMsg = 0;

struct LaunchedPanel {
    HANDLE process = nullptr;
    DWORD pid = 0;
};

std::mutex panelLaunchMutex;
std::vector<LaunchedPanel> launchedPanels;
std::vector<DWORD> quitClosedPanelPids;

std::mutex startupWarningMutex;
std::wstring startupWarningText;

struct TrayUpdateState {
    std::string state;
    std::string available;
    uint64_t connections = 0;
    int64_t asking = 0;
};

bool trayServiceMode = false; // Written once, before the icon is there.
std::mutex trayUpdateMutex;
TrayUpdateState trayUpdateState;

// A new device that asks, on its way from the poller to the window, and the answer on its way back.
std::mutex questionMutex;
tv::DeviceQuestion openQuestion;
std::string answeredQuestion;
bool answeredYes = false;
HANDLE answerEvent = nullptr;

uint16_t trayApiPort() {
    static const uint16_t cached = []() -> uint16_t {
        wchar_t buf[16]{};
        DWORD n = GetEnvironmentVariableW(L"TAILREMOTE_PANEL_PORT", buf, ARRAYSIZE(buf));
        if (n > 0 && n < ARRAYSIZE(buf)) {
            wchar_t* end = nullptr;
            unsigned long v = wcstoul(buf, &end, 10);
            if (end && *end == L'\0' && v >= 1024 && v <= 65535) {
                return static_cast<uint16_t>(v);
            }
        }
        return 17581;
    }();
    return cached;
}

tv::http::ClientResponse trayApi(const wchar_t* method, const wchar_t* path, std::string body = {}) {
    const uint16_t port = trayApiPort();
    std::wstring headers = L"Origin: http://127.0.0.1:" + std::to_wstring(port) + L"\r\n";
    if (const std::string localKey = tv::settings::readLocalKey(); !localKey.empty()) {
        headers += tv::settings::kLocalKeyHeaderW;
        headers += L": ";
        headers += tv::i18n::toWide(localKey);
        headers += L"\r\n";
    }
    tv::http::RequestOptions opts;
    opts.method = method;
    opts.path = path;
    opts.headers = headers.c_str();
    opts.body = std::move(body);
    opts.maxBytes = 256 * 1024;
    opts.shouldCancel = [] { return quitting.load(); };
    return tv::http::requestDirect(L"127.0.0.1", port, opts, 500, 500, 500, 1000);
}

bool fetchTrayUpdateState(TrayUpdateState& out) {
    auto resp = trayApi(L"GET", L"/api/status");
    if (!resp.transportOk || resp.truncated || resp.status != 200) return false;
    auto doc = tv::JsonDoc::parse(resp.body);
    if (!doc) return false;
    out.connections = static_cast<uint64_t>((std::max)(int64_t{0}, doc.root().i64("connections")));
    out.asking = doc.root().i64("asking");
    auto u = doc.root()["update"];
    if (!u.isObject()) return false;
    out.state = u.str("state", "idle");
    out.available = u.str("available");
    return true;
}

// Passes the answer on, then shows the question that waits longest, or takes the window away.
void syncDeviceQuestion(bool asking) {
    std::string answered;
    bool yes = false;
    {
        std::lock_guard lock(questionMutex);
        answered = answeredQuestion;
        yes = answeredYes;
    }
    if (!answered.empty()) {
        auto body = tv::MutJsonDoc::object();
        body.root().set(yes ? "allow" : "refuse", answered);
        if (!trayApi(L"POST", L"/api/devices", body.dump()).transportOk) return; // again with the next round
        std::lock_guard lock(questionMutex);
        answeredQuestion.clear();
    }
    tv::DeviceQuestion next;
    if (asking) {
        const auto resp = trayApi(L"GET", L"/api/devices");
        const auto doc = tv::JsonDoc::parse(resp.status == 200 ? resp.body : std::string{});
        doc["asking"].forEachArray([&](tv::JsonVal q) {
            if (next.id.empty() && q.str("id") != answered) next = {q.str("id"), q.str("name"), q.str("number")};
        });
    }
    std::lock_guard lock(questionMutex);
    if (next.id == openQuestion.id || (!next.id.empty() && next.id == answeredQuestion)) return;
    openQuestion = std::move(next);
    PostMessageW(icon.hWnd, msgDeviceQuestion, 0, 0);
}

void sleepInterruptible(DWORD ms) {
    if (stopEvent) {
        WaitForSingleObject(stopEvent, ms);
        return;
    }
    const ULONGLONG deadline = GetTickCount64() + ms;
    while (!quitting && GetTickCount64() < deadline) {
        Sleep(100);
    }
}

std::wstring connectedLabel(std::string_view lang, uint64_t connections) {
    return tv::i18n::format(tv::i18n::tr(lang, tv::i18n::Key::StatusConnectedFmt), L"{n}", std::to_wstring(connections));
}

/** Whoever sits here sees on the icon that somebody is connected. */
void showConnections(uint64_t connections) {
    NOTIFYICONDATAW tip = icon;
    tip.uFlags = NIF_TIP;
    std::wstring text = L"Lance Remote";
    if (connections) text += L" \u2014 " + connectedLabel(tv::resolvedLanguage(), connections);
    wcsncpy_s(tip.szTip, text.c_str(), _TRUNCATE);
    Shell_NotifyIconW(NIM_MODIFY, &tip);
}

void pollUpdateStateLoop() {
    sleepInterruptible(2000);
    while (!quitting) {
        TrayUpdateState next;
        bool inFlight = false;
        int64_t asking = 0;
        if (fetchTrayUpdateState(next)) {
            inFlight = (next.state == "downloading" ||
                        next.state == "verifying" ||
                        next.state == "installing");
            showConnections(next.connections);
            asking = next.asking;
            std::lock_guard lock(trayUpdateMutex);
            trayUpdateState = std::move(next);
        } else if (!quitting) {
            // Nobody is connected to a host that does not answer.
            showConnections(0);
            std::lock_guard lock(trayUpdateMutex);
            trayUpdateState.connections = 0;
        }
        if (!quitting) syncDeviceQuestion(asking > 0);
        const DWORD pause = inFlight || asking > 0 ? 2000 : 5000;
        const HANDLE wake[] = {stopEvent, answerEvent};
        if (!stopEvent || !answerEvent || WaitForMultipleObjects(2, wake, FALSE, pause) == WAIT_FAILED) sleepInterruptible(pause);
    }
}

std::wstring trayUpdateLabel(std::string_view lang, const TrayUpdateState& u) {
    if (u.state == "downloading") return tv::i18n::tr(lang, tv::i18n::Key::UpdateDownloading);
    if (u.state == "verifying") return tv::i18n::tr(lang, tv::i18n::Key::UpdateVerifying);
    if (u.state == "installing") return tv::i18n::tr(lang, tv::i18n::Key::UpdateInstalling);
    if (!u.available.empty()) {
        return tv::i18n::format(
            tv::i18n::tr(lang, tv::i18n::Key::TrayUpdateAvailableFmt),
            L"{version}",
            tv::i18n::toWide(u.available));
    }
    return {};
}

bool isMutexPresent(const wchar_t* name) {
    HANDLE m = OpenMutexW(SYNCHRONIZE, FALSE, name);
    if (m) {
        CloseHandle(m);
        return true;
    }
    return GetLastError() == ERROR_ACCESS_DENIED;
}

bool stopForOtherBuild(bool show) {
    const auto other = tv::otherBuildPath();
    if (other.empty()) return false;
    const auto text = tv::otherBuildMessage(other);
    OutputDebugStringW(text.c_str());
    if (show) MessageBoxW(nullptr, text.c_str(), L"Lance Remote", MB_ICONWARNING);
    return true;
}

bool isServiceHostRunning() {
    return isMutexPresent(L"Global\\TailRemote.Host");
}

void waitForServiceHost(DWORD timeoutMs) {
    const ULONGLONG deadline = GetTickCount64() + timeoutMs;
    while (!quitting && !isServiceHostRunning() && GetTickCount64() < deadline) {
        Sleep(100);
    }
}

bool spawnPanelProcess(const wchar_t* params, PROCESS_INFORMATION& pi) {
    auto dir = tv::executableDirectory();
    auto app = tv::fs::join(dir, L"LanceRemote.exe");
    std::wstring cmdLine = L"\"" + app + L"\" --panel";
    if (params && *params) {
        cmdLine += L" ";
        cmdLine += params;
    }
    STARTUPINFOW si{sizeof(si)};
    si.dwFlags = STARTF_USESHOWWINDOW;
    si.wShowWindow = SW_SHOWNORMAL;
    if (!CreateProcessW(app.c_str(), cmdLine.data(), nullptr, nullptr, FALSE, 0, nullptr, dir.c_str(), &si, &pi)) {
        return false;
    }
    AllowSetForegroundWindow(pi.dwProcessId);
    CloseHandle(pi.hThread);
    return true;
}

void requestOpenPanelOnExistingTray() {
    const ULONGLONG deadline = GetTickCount64() + 5000;
    while (true) {
        if (HWND existing = FindWindowW(L"TailRemoteHost", nullptr)) {
            DWORD pid = 0;
            if (GetWindowThreadProcessId(existing, &pid) && pid) {
                AllowSetForegroundWindow(pid);
            }
            if (PostMessageW(existing, msgOpenPanel, 0, 0)) return;
            if (GetLastError() == ERROR_ACCESS_DENIED) {
                PROCESS_INFORMATION pi{};
                if (spawnPanelProcess(nullptr, pi)) CloseHandle(pi.hProcess);
            }
            return;
        }
        if (!isMutexPresent(L"Local\\TailRemote.Tray") && !isMutexPresent(L"Local\\TailRemote.Host")) {
            return;
        }
        if (GetTickCount64() >= deadline) return;
        Sleep(25);
    }
}

void closeExistingTrayAndWait(DWORD timeoutMs) {
    HWND existing = FindWindowW(L"TailRemoteHost", nullptr);
    if (!existing) return;
    DWORD pid = 0;
    GetWindowThreadProcessId(existing, &pid);
    HANDLE proc = (pid && pid != GetCurrentProcessId()) ? OpenProcess(SYNCHRONIZE, FALSE, pid) : nullptr;
    PostMessageW(existing, WM_CLOSE, 0, 0);
    if (proc) {
        WaitForSingleObject(proc, timeoutMs);
        CloseHandle(proc);
    } else {
        const ULONGLONG deadline = GetTickCount64() + timeoutMs;
        while (IsWindow(existing) && GetTickCount64() < deadline) Sleep(50);
    }
}

HANDLE acquireTrayMutexWithHandoff(bool serviceMode, bool managedService, bool openPanelOnExisting) {
    HANDLE traySingle = CreateMutexW(nullptr, FALSE, L"Local\\TailRemote.Tray");
    const DWORD err = GetLastError();
    const bool trayExists = (traySingle && err == ERROR_ALREADY_EXISTS) ||
                            (!traySingle && err == ERROR_ACCESS_DENIED);
    if (!traySingle && !trayExists) return nullptr;
    if (!trayExists) return traySingle;

    // Wait for an existing Local\TailRemote.Tray mutex to clear during mode transitions.
    bool shouldReplace = !serviceMode;
    if (serviceMode && isMutexPresent(L"Local\\TailRemote.Host")) {
        shouldReplace = true;
    }
    if (!shouldReplace) {
        if (openPanelOnExisting) {
            if (managedService) {
                auto sr = tv::ensureServiceRunning(true);
                if (sr.status == tv::ServiceStartStatus::Failed && !sr.error.empty()) {
                    std::wstring text = tv::i18n::text(tv::i18n::toWide(sr.error));
                    OutputDebugStringW(text.c_str());
                    MessageBoxW(nullptr, text.c_str(), L"Lance Remote", MB_ICONWARNING);
                }
                if (sr.status == tv::ServiceStartStatus::AlreadyRunning ||
                    sr.status == tv::ServiceStartStatus::Started) {
                    waitForServiceHost(5000);
                }
            } else if (serviceMode) {
                waitForServiceHost(2000);
            }
            requestOpenPanelOnExistingTray();
        }
        if (traySingle) CloseHandle(traySingle);
        return nullptr;
    }

    if (traySingle) CloseHandle(traySingle);
    closeExistingTrayAndWait(5000);
    const ULONGLONG deadline = GetTickCount64() + 5000;
    while (GetTickCount64() < deadline) {
        traySingle = CreateMutexW(nullptr, FALSE, L"Local\\TailRemote.Tray");
        if (!traySingle) return nullptr;
        if (GetLastError() != ERROR_ALREADY_EXISTS) return traySingle;
        CloseHandle(traySingle);
        Sleep(100);
    }
    return nullptr;
}

void pruneExitedPanelsLocked() {
    auto it = launchedPanels.begin();
    while (it != launchedPanels.end()) {
        if (!it->process || WaitForSingleObject(it->process, 0) != WAIT_TIMEOUT) {
            if (it->process) CloseHandle(it->process);
            it = launchedPanels.erase(it);
        } else {
            ++it;
        }
    }
}

void panel(const wchar_t* params = nullptr) {
    std::lock_guard lock(panelLaunchMutex);
    if (quitting.load()) return;
    pruneExitedPanelsLocked();
    PROCESS_INFORMATION pi{};
    if (spawnPanelProcess(params, pi)) {
        launchedPanels.push_back({pi.hProcess, pi.dwProcessId});
    }
}

void closeOpenPanelsForPort(uint16_t targetPort, std::vector<DWORD>& closedPids, bool* accessDeniedOut = nullptr) {
    struct EnumCtx {
        uint16_t targetPort = 17581;
        std::vector<DWORD>* closedPids = nullptr;
        bool accessDenied = false;
    } ctx{targetPort, &closedPids};
    EnumWindows([](HWND hwnd, LPARAM lp) -> BOOL {
        auto* c = reinterpret_cast<EnumCtx*>(lp);
        wchar_t cls[64]{};
        if (!GetClassNameW(hwnd, cls, ARRAYSIZE(cls)) || wcscmp(cls, kPanelWindowClass) != 0) return TRUE;
        const auto rawPort = reinterpret_cast<uintptr_t>(GetPropW(hwnd, kPanelPortProp));
        const uint16_t port = (rawPort >= 1024 && rawPort <= 65535) ? static_cast<uint16_t>(rawPort) : 17581;
        if (port != c->targetPort) return TRUE;
        DWORD pid = 0;
        GetWindowThreadProcessId(hwnd, &pid);
        if (pid && std::find(c->closedPids->begin(), c->closedPids->end(), pid) != c->closedPids->end()) {
            return TRUE;
        }
        if (PostMessageW(hwnd, WM_CLOSE, 0, 0)) {
            if (pid) c->closedPids->push_back(pid);
        } else if (GetLastError() == ERROR_ACCESS_DENIED) {
            c->accessDenied = true;
        }
        return TRUE;
    }, reinterpret_cast<LPARAM>(&ctx));
    if (accessDeniedOut) *accessDeniedOut = ctx.accessDenied;
}

bool hasPendingUnclosedPanel(const std::vector<DWORD>& closedPids) {
    std::lock_guard lock(panelLaunchMutex);
    pruneExitedPanelsLocked();
    for (const auto& entry : launchedPanels) {
        if (std::find(closedPids.begin(), closedPids.end(), entry.pid) == closedPids.end()) {
            return true;
        }
    }
    return false;
}

bool isPanelMutexPresent(uint16_t port) {
    std::wstring name = (port != 17581)
        ? (L"Local\\TailRemote.NativePanel." + std::to_wstring(port))
        : L"Local\\TailRemote.NativePanel";
    return isMutexPresent(name.c_str());
}

void finishClosingPanelForQuit() {
    if (!quitRequested) return;
    const uint16_t port = trayApiPort();
    auto needsWait = [&] {
        return hasPendingUnclosedPanel(quitClosedPanelPids) ||
               (quitClosedPanelPids.empty() && isPanelMutexPresent(port));
    };
    if (!needsWait()) return;
    const ULONGLONG deadline = GetTickCount64() + 3000;
    while (GetTickCount64() < deadline) {
        bool accessDenied = false;
        closeOpenPanelsForPort(port, quitClosedPanelPids, &accessDenied);
        if (accessDenied || !needsWait()) return;
        Sleep(25);
    }
    closeOpenPanelsForPort(port, quitClosedPanelPids);
    std::lock_guard lock(panelLaunchMutex);
    pruneExitedPanelsLocked();
    for (const auto& entry : launchedPanels) {
        if (std::find(quitClosedPanelPids.begin(), quitClosedPanelPids.end(), entry.pid) == quitClosedPanelPids.end()) {
            TerminateProcess(entry.process, 0);
        }
    }
}

LRESULT CALLBACK messages(HWND window, UINT msg, WPARAM w, LPARAM l) {
    if (taskbarCreatedMsg && msg == taskbarCreatedMsg) {
        Shell_NotifyIconW(NIM_ADD, &icon);
        return 0;
    }
    if (msg == msgStartupWarning) {
        std::wstring text;
        {
            std::lock_guard lock(startupWarningMutex);
            text = std::move(startupWarningText);
            startupWarningText.clear();
        }
        if (!quitting && !text.empty()) {
            MessageBoxW(window, text.c_str(), L"Lance Remote", MB_ICONWARNING);
        }
        return 0;
    }
    if (msg == msgDeviceQuestion) {
        tv::DeviceQuestion question;
        {
            std::lock_guard lock(questionMutex);
            question = openQuestion;
        }
        if (!quitting) tv::showDeviceQuestion(question, [](const std::string& id, bool allow) {
            {
                std::lock_guard lock(questionMutex);
                openQuestion = {};
                answeredQuestion = id;
                answeredYes = allow;
            }
            if (answerEvent) SetEvent(answerEvent);
        });
        return 0;
    }
    if (msg == msgOpenPanel) { panel(); return 0; }
    if (msg == tray && l == WM_LBUTTONUP) { panel(); return 0; }
    if (msg == tray && l == WM_RBUTTONUP) {
        auto lang = tv::resolvedLanguage();
        TrayUpdateState cachedUpdate;
        {
            std::lock_guard lock(trayUpdateMutex);
            cachedUpdate = trayUpdateState;
        }
        std::wstring updateLabel = trayUpdateLabel(lang, cachedUpdate);
        HMENU menu = CreatePopupMenu();
        if (cachedUpdate.connections) AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, connectedLabel(lang, cachedUpdate.connections).c_str());
        AppendMenuW(menu, MF_STRING, 1, tv::i18n::tr(lang, tv::i18n::Key::TrayOpen).c_str());
        if (!updateLabel.empty()) {
            AppendMenuW(menu, MF_STRING, 3, updateLabel.c_str());
        }
        const bool autoUpdate = tv::autoUpdate();
        const bool canAutoUpdate = tv::serviceInstalled() || tv::updater::canInstallUnattended();
        AppendMenuW(menu, MF_STRING | (canAutoUpdate ? 0 : MF_GRAYED) | (autoUpdate && canAutoUpdate ? MF_CHECKED : 0), 4,
                    tv::i18n::tr(lang, tv::i18n::Key::UpdateAutoMenu).c_str());
        // Every language by its own name, so that it can be found again after a wrong choice.
        HMENU languages = CreatePopupMenu();
        const auto& choices = tv::i18n::allOptions();
        const auto chosen = tv::i18n::normalizePreference(tv::settings::read()["language"].str());
        for (UINT i = 0; i < choices.size(); ++i)
            AppendMenuW(languages, MF_STRING | (chosen == choices[i].code ? MF_CHECKED : 0), 10 + i,
                        i ? choices[i].label : tv::i18n::tr(lang, tv::i18n::Key::LanguageFollowSystem).c_str());
        AppendMenuW(menu, MF_POPUP, reinterpret_cast<UINT_PTR>(languages), tv::i18n::tr(lang, tv::i18n::Key::Language).c_str());
        AppendMenuW(menu, MF_SEPARATOR, 0, nullptr);
        if (trayServiceMode) AppendMenuW(menu, MF_STRING | MF_GRAYED, 0, tv::i18n::tr(lang, tv::i18n::Key::TrayStopHint).c_str());
        AppendMenuW(menu, MF_STRING, 2, tv::i18n::tr(lang, trayServiceMode ? tv::i18n::Key::TrayHide : tv::i18n::Key::TrayQuit).c_str());
        POINT pt{}; GetCursorPos(&pt); SetForegroundWindow(window);
        auto choice = TrackPopupMenu(menu, TPM_RETURNCMD | TPM_RIGHTBUTTON, pt.x, pt.y, 0, window, nullptr);
        DestroyMenu(menu);
        if (choice == 1) panel();
        if (choice == 3) {
            const bool inFlight = cachedUpdate.state == "downloading" ||
                                  cachedUpdate.state == "verifying" ||
                                  cachedUpdate.state == "installing";
            panel(inFlight ? nullptr : L"--check-updates");
        }
        if (choice == 4) {
            auto change = tv::JsonDoc::parse(autoUpdate ? R"({"autoUpdate":false})" : R"({"autoUpdate":true})");
            tv::saveSettings(change.root(), nullptr);
        }
        if (choice >= 10 && size_t(choice - 10) < choices.size()) {
            tv::saveSettings(tv::JsonDoc::parse(std::string(R"({"language":")") + choices[choice - 10].code + "\"}").root(), nullptr);
        }
        if (choice == 2 && IsWindow(window)) {
            {
                std::lock_guard lock(panelLaunchMutex);
                quitting = true;
                quitRequested = true;
            }
            if (stopEvent) SetEvent(stopEvent);
            closeOpenPanelsForPort(trayApiPort(), quitClosedPanelPids);
            DestroyWindow(window);
        }
        return 0;
    }
    if (msg == WM_DESTROY) {
        quitting = true;
        if (stopEvent) SetEvent(stopEvent);
        Shell_NotifyIconW(NIM_DELETE, &icon);
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(window,msg,w,l);
}
}
int WINAPI wWinMain(HINSTANCE instance, HINSTANCE, PWSTR args, int show) {
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    tv::resolvedLanguage();
    {
        int wargc = 0;
        if (LPWSTR* wargv = CommandLineToArgvW(GetCommandLineW(), &wargc)) {
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--read-clipboard-files") {
                LocalFree(wargv);
                return tv::Transfer::runReadClipboardFilesHelper();
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--setup") {
                LocalFree(wargv);
                return installer::runInstaller(instance, show);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--panel") {
                if (stopForOtherBuild(true)) return 1;
                LocalFree(wargv);
                return tv::runPanel(instance, args ? args : L"", show);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--apply-update") {
                if (stopForOtherBuild(false)) return 1;
                std::vector<std::wstring> uargs;
                for (int i = 1; i < wargc; ++i) uargs.emplace_back(wargv[i]);
                LocalFree(wargv);
                return tv::updater::runApplyUpdate(uargs);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--install-vdd") {
                std::vector<std::wstring> vargs;
                for (int i = 1; i < wargc; ++i) vargs.emplace_back(wargv[i]);
                LocalFree(wargv);
                return tv::vdd::runInstallVdd(vargs);
            }
            if (wargc >= 2 && std::wstring_view(wargv[1]) == L"--sync-firewall") {
                LocalFree(wargv);
                return tv::ensureFirewallRules() ? 0 : 1;
            }
            LocalFree(wargv);
        }
    }
    auto cliArgs = tv::commandLineArgs();
    if (tv::isCliCommand(cliArgs)) return tv::runCli(cliArgs, true);
    std::wstring_view arg(args ? args : L"");
    if (stopForOtherBuild(arg.empty() || arg == L"--tray")) return 1;
    if (arg == L"--service") return tv::runService();
    if (arg == L"--install-service") return tv::installService();
    if (arg == L"--install-service --restart") return tv::installService(true);
    if (arg == L"--finish-update") return tv::updater::finishInterruptedUpdate();
    if (arg == L"--uninstall-service") return tv::uninstallService();
    if (arg == L"--start-service") return tv::startService();
    if (arg == L"--request-start-service") return tv::requestStartService();
    if (arg == L"--host") {
        tv::allowHighTimerResolution();
        HANDLE single = CreateMutexW(nullptr, FALSE, L"Global\\TailRemote.Host");
        if (!single) return 1;
        if (GetLastError() == ERROR_ALREADY_EXISTS) { CloseHandle(single); return 0; }
        HANDLE stopEvt = OpenEventW(SYNCHRONIZE, FALSE, L"Global\\TailRemote.ServiceStop");
        std::thread watcher([stopEvt] {
            if (!stopEvt) return;
            WaitForSingleObject(stopEvt, INFINITE);
            quitting = true;
            CloseHandle(stopEvt);
        });
        int result = 0;
        RoInitialize(RO_INIT_MULTITHREADED);
        std::string err;
        if (!tv::serve(false, quitting, nullptr, nullptr, nullptr, &err)) {
            OutputDebugStringA(err.c_str());
            result = 1;
        }
        RoUninitialize();
        quitting = true;
        if (watcher.joinable()) watcher.detach();
        CloseHandle(single);
        return result;
    }

    const bool managedService = tv::serviceManaged();
    const bool serviceMode = managedService || isServiceHostRunning();
    trayServiceMode = serviceMode;
    HANDLE hostSingle = nullptr;
    if (!serviceMode) {
        hostSingle = CreateMutexW(nullptr, FALSE, L"Local\\TailRemote.Host");
        const DWORD err = GetLastError();
        const bool hostExists = (hostSingle && err == ERROR_ALREADY_EXISTS) ||
                                (!hostSingle && err == ERROR_ACCESS_DENIED);
        if (!hostSingle && !hostExists) return 1;
        if (hostExists) {
            if (arg != L"--tray") requestOpenPanelOnExistingTray();
            if (hostSingle) CloseHandle(hostSingle);
            return 0;
        }
    }
    HANDLE traySingle = acquireTrayMutexWithHandoff(serviceMode, managedService, arg != L"--tray");
    if (!traySingle) {
        if (hostSingle) CloseHandle(hostSingle);
        return 0;
    }
    tv::ensureDefaultLaunchAtLogin();

    taskbarCreatedMsg = RegisterWindowMessageW(L"TaskbarCreated");
    WNDCLASSW wc{};
    wc.lpfnWndProc = messages; wc.hInstance = instance; wc.lpszClassName = L"TailRemoteHost";
    RegisterClassW(&wc);
    HWND window = CreateWindowW(wc.lpszClassName, L"Lance Remote", 0, 0,0,0,0,nullptr,nullptr,instance,nullptr);
    if (!window) {
        CloseHandle(traySingle);
        if (hostSingle) CloseHandle(hostSingle);
        return 1;
    }
    icon.hWnd = window; icon.uID = 1; icon.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
    icon.uCallbackMessage = tray; icon.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(101));
    wcscpy_s(icon.szTip,L"Lance Remote");
    Shell_NotifyIconW(NIM_ADD, &icon);
    stopEvent = CreateEventW(nullptr, TRUE, FALSE, nullptr);
    answerEvent = CreateEventW(nullptr, FALSE, FALSE, nullptr);
    int result = 0;
    std::thread host;
    std::thread bridge;
    std::thread updatePoller(pollUpdateStateLoop);
    if (serviceMode) bridge = std::thread(tv::runWgcTrayBridgeServer, std::cref(quitting));
    if (!serviceMode) {
        host = std::thread([&]{
            RoInitialize(RO_INIT_MULTITHREADED);
            std::string err;
            if (!tv::serve(false, quitting, nullptr, nullptr, nullptr, &err)) {
                std::wstring text = tv::i18n::text(tv::i18n::toWide(err));
                OutputDebugStringW(text.c_str());
                MessageBoxW(nullptr, text.c_str(), L"Lance Remote", MB_ICONERROR);
                result = 1;
            }
            PostMessageW(window,WM_CLOSE,0,0);
            RoUninitialize();
        });
    }
    std::thread serviceStartup;
    const bool openPanel = (arg != L"--tray");
    if (serviceMode && (openPanel || managedService)) {
        serviceStartup = std::thread([openPanel, managedService, window] {
            const HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
            bool waitHost = true;
            if (managedService && !quitting) {
                auto sr = tv::ensureServiceRunning(openPanel, &quitting);
                if (sr.status == tv::ServiceStartStatus::InProgress ||
                    sr.status == tv::ServiceStartStatus::Cancelled ||
                    sr.status == tv::ServiceStartStatus::Failed) {
                    waitHost = false;
                }
                if (sr.status == tv::ServiceStartStatus::Failed && openPanel && !quitting && !sr.error.empty()) {
                    std::wstring text = tv::i18n::text(tv::i18n::toWide(sr.error));
                    OutputDebugStringW(text.c_str());
                    {
                        std::lock_guard lock(startupWarningMutex);
                        startupWarningText = std::move(text);
                    }
                    PostMessageW(window, msgStartupWarning, 0, 0);
                }
            }
            if (openPanel && !quitting) {
                if (waitHost) waitForServiceHost(5000);
                if (!quitting) panel();
            }
            if (SUCCEEDED(hr)) CoUninitialize();
        });
    } else if (!serviceMode && openPanel) {
        panel();
    }
    MSG msg{}; while (GetMessageW(&msg,nullptr,0,0) > 0) {
        if (tv::deviceQuestionMessage(msg)) continue;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    quitting = true;
    if (stopEvent) SetEvent(stopEvent);
    if (serviceStartup.joinable()) serviceStartup.join();
    finishClosingPanelForQuit();
    if (updatePoller.joinable()) updatePoller.join();
    if (bridge.joinable()) bridge.join();
    if (host.joinable()) host.join();
    {
        std::lock_guard lock(panelLaunchMutex);
        for (auto& entry : launchedPanels) {
            if (entry.process) CloseHandle(entry.process);
        }
        launchedPanels.clear();
    }
    if (stopEvent) {
        CloseHandle(stopEvent);
        stopEvent = nullptr;
    }
    if (answerEvent) CloseHandle(answerEvent);
    CloseHandle(traySingle);
    if (hostSingle) CloseHandle(hostSingle);
    return result;
}
