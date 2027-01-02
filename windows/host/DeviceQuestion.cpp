#include "DeviceQuestion.h"
#include "I18n.h"
#include "Tailnet.h"
#include <algorithm>
#include <iterator>
#include <utility>

namespace tv {
namespace {
constexpr int kText = 1, kName = 2, kNumber = 3; // the buttons are IDOK and IDCANCEL
constexpr UINT_PTR kReadyTimer = 1;
constexpr UINT kReadyAfterMs = 1000;

HWND window = nullptr;
HFONT textFont = nullptr, nameFont = nullptr, numberFont = nullptr;
DeviceQuestion current;
std::function<void(const std::string&, bool)> onAnswer;

// The name was chosen by the device that asks, so it has a line of its own where it cannot pass for our words.
void layout() {
    const int dpi = static_cast<int>(GetDpiForWindow(window));
    const auto px = [&](int value) { return MulDiv(value, dpi, 96); };
    NONCLIENTMETRICSW metrics{sizeof(metrics)};
    SystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS, sizeof(metrics), &metrics, 0, dpi);
    for (HFONT font : {textFont, nameFont, numberFont}) if (font) DeleteObject(font);
    LOGFONTW face = metrics.lfMessageFont;
    textFont = CreateFontIndirectW(&face);
    face.lfWeight = FW_SEMIBOLD;
    nameFont = CreateFontIndirectW(&face);
    face.lfHeight *= 2;
    numberFont = CreateFontIndirectW(&face);

    const int margin = px(16), width = px(340);
    int y = margin;
    HDC dc = GetDC(window);
    for (const auto& [id, font] : {std::pair{kText, textFont}, std::pair{kName, nameFont}, std::pair{kNumber, numberFont}}) {
        const HWND line = GetDlgItem(window, id);
        wchar_t text[512]{};
        GetWindowTextW(line, text, static_cast<int>(std::size(text)));
        RECT box{0, 0, width, 0};
        const auto old = SelectObject(dc, font);
        DrawTextW(dc, text, -1, &box, DT_CALCRECT | DT_WORDBREAK | DT_EDITCONTROL | DT_NOPREFIX);
        SelectObject(dc, old);
        SendMessageW(line, WM_SETFONT, reinterpret_cast<WPARAM>(font), TRUE);
        MoveWindow(line, margin, y, width, box.bottom, TRUE);
        y += box.bottom + px(8);
    }
    ReleaseDC(window, dc);
    y += px(8);
    const int gap = px(8), button = (width - gap) / 2, height = px(32);
    int x = margin;
    for (const int id : {IDOK, IDCANCEL}) {
        SendDlgItemMessageW(window, id, WM_SETFONT, reinterpret_cast<WPARAM>(textFont), TRUE);
        MoveWindow(GetDlgItem(window, id), x, y, button, height, TRUE);
        x += button + gap;
    }

    RECT frame{0, 0, width + 2 * margin, y + height + margin};
    AdjustWindowRectExForDpi(&frame, static_cast<DWORD>(GetWindowLongPtrW(window, GWL_STYLE)), FALSE,
                             static_cast<DWORD>(GetWindowLongPtrW(window, GWL_EXSTYLE)), dpi);
    const int w = frame.right - frame.left, h = frame.bottom - frame.top;
    RECT area{};
    SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
    // It comes up by itself, maybe in the middle of a sentence: it takes no focus, so no key that is typed answers it.
    SetWindowPos(window, HWND_TOPMOST, (std::max)(area.left, area.right - w - margin), (std::max)(area.top, area.bottom - h - margin),
                 w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
    InvalidateRect(window, nullptr, TRUE);
}

void hide() {
    KillTimer(window, kReadyTimer);
    ShowWindow(window, SW_HIDE);
    current = {};
}

void answer(bool allow) {
    if (current.id.empty() || (allow && !IsWindowEnabled(GetDlgItem(window, IDOK)))) return;
    const auto id = current.id;
    hide();
    onAnswer(id, allow);
}

LRESULT CALLBACK questionProc(HWND w, UINT msg, WPARAM wp, LPARAM lp) {
    switch (msg) {
    case WM_COMMAND:
        if (HIWORD(wp) == BN_CLICKED && (LOWORD(wp) == IDOK || LOWORD(wp) == IDCANCEL)) answer(LOWORD(wp) == IDOK);
        return 0;
    case WM_CLOSE:
        answer(false);
        return 0;
    case WM_TIMER:
        KillTimer(w, kReadyTimer);
        EnableWindow(GetDlgItem(w, IDOK), TRUE);
        return 0;
    case WM_SETFOCUS:
        SetFocus(GetDlgItem(w, IDCANCEL));
        return 0;
    case DM_GETDEFID:
        return MAKELRESULT(IDCANCEL, DC_HASDEFID);
    case WM_DPICHANGED:
        if (!current.id.empty()) layout();
        return 0;
    default:
        return DefWindowProcW(w, msg, wp, lp);
    }
}

bool create() {
    if (window) return true;
    const auto instance = GetModuleHandleW(nullptr);
    WNDCLASSW wc{};
    wc.lpfnWndProc = questionProc;
    wc.hInstance = instance;
    wc.lpszClassName = L"TailRemote.DeviceQuestion";
    wc.hCursor = LoadCursorW(nullptr, IDC_ARROW);
    wc.hIcon = LoadIconW(instance, MAKEINTRESOURCEW(101));
    wc.hbrBackground = GetSysColorBrush(COLOR_3DFACE);
    RegisterClassW(&wc);
    window = CreateWindowExW(WS_EX_TOPMOST | WS_EX_APPWINDOW, wc.lpszClassName, L"Lance Remote", WS_POPUP | WS_CAPTION | WS_SYSMENU,
                             0, 0, 0, 0, nullptr, nullptr, instance, nullptr);
    if (!window) return false;
    const auto add = [&](const wchar_t* kind, int id, DWORD style) {
        CreateWindowExW(0, kind, L"", WS_CHILD | WS_VISIBLE | style, 0, 0, 0, 0, window,
                        reinterpret_cast<HMENU>(static_cast<INT_PTR>(id)), instance, nullptr);
    };
    for (const int id : {kText, kName, kNumber}) add(L"STATIC", id, SS_LEFT | SS_NOPREFIX | SS_EDITCONTROL);
    add(L"BUTTON", IDOK, WS_TABSTOP | BS_PUSHBUTTON);
    add(L"BUTTON", IDCANCEL, WS_TABSTOP | BS_DEFPUSHBUTTON);
    return true;
}
} // namespace

void showDeviceQuestion(const DeviceQuestion& question, std::function<void(const std::string&, bool)> answered) {
    if (question.id.empty()) {
        if (window && !current.id.empty()) hide();
        return;
    }
    if (question.id == current.id || !create()) return;
    current = question;
    onAnswer = std::move(answered);
    // A click that was meant for something else must not say yes.
    const HWND allow = GetDlgItem(window, IDOK), refuse = GetDlgItem(window, IDCANCEL);
    if (GetFocus() == allow) SetFocus(refuse);
    EnableWindow(allow, FALSE);
    SetTimer(window, kReadyTimer, kReadyAfterMs, nullptr);
    const auto lang = resolvedLanguage();
    SetDlgItemTextW(window, kText, i18n::tr(lang, i18n::Key::DeviceAskText).c_str());
    SetDlgItemTextW(window, kName, i18n::toWide(question.name).c_str());
    SetDlgItemTextW(window, kNumber, i18n::toWide(question.number).c_str());
    SetWindowTextW(allow, i18n::tr(lang, i18n::Key::DeviceAskAllow).c_str());
    SetWindowTextW(refuse, i18n::tr(lang, i18n::Key::DeviceAskRefuse).c_str());
    layout();
}

bool deviceQuestionMessage(MSG& msg) {
    return window && IsWindowVisible(window) && IsDialogMessageW(window, &msg);
}
} // namespace tv
