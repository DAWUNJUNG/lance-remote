#include "OtherBuild.h"
#include "I18n.h"
#include "WinFs.h"
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <cwchar>
#include <vector>

namespace tv {
namespace {

std::wstring installedExecutable(HKEY root, const wchar_t* key = L"Software\\TailRemote",
                                 const wchar_t* exe = L"TailRemote.exe") {
    wchar_t dir[MAX_PATH]{};
    DWORD size = sizeof(dir);
    if (RegGetValueW(root, key, L"InstallLocation", RRF_RT_REG_SZ, nullptr, dir, &size) !=
            ERROR_SUCCESS || !dir[0]) {
        return {};
    }
    return fs::join(dir, exe);
}

std::wstring trayExecutable() {
    DWORD pid = 0;
    HWND window = FindWindowW(L"TailRemoteHost", nullptr);
    if (!window || !GetWindowThreadProcessId(window, &pid)) return {};
    HANDLE process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, FALSE, pid);
    if (!process) return {};
    wchar_t path[1024]{};
    DWORD length = ARRAYSIZE(path);
    const BOOL ok = QueryFullProcessImageNameW(process, 0, path, &length);
    CloseHandle(process);
    return ok ? std::wstring(path, length) : std::wstring();
}

} // namespace

std::wstring serviceExecutable(const wchar_t* service) {
    std::wstring exe;
    SC_HANDLE scm = OpenSCManagerW(nullptr, nullptr, SC_MANAGER_CONNECT);
    if (!scm) return exe;
    if (SC_HANDLE svc = OpenServiceW(scm, service, SERVICE_QUERY_CONFIG)) {
        DWORD size = 0;
        QueryServiceConfigW(svc, nullptr, 0, &size);
        std::vector<BYTE> buffer(size);
        auto* config = reinterpret_cast<QUERY_SERVICE_CONFIGW*>(buffer.data());
        if (size && QueryServiceConfigW(svc, config, size, &size) && config->lpBinaryPathName) {
            int argc = 0;
            if (LPWSTR* argv = CommandLineToArgvW(config->lpBinaryPathName, &argc)) {
                if (argc > 0) exe = argv[0];
                LocalFree(argv);
            }
        }
        CloseServiceHandle(svc);
    }
    CloseServiceHandle(scm);
    return exe;
}

std::wstring installLockPath() {
    std::wstring dir = L"C:\\Program Files";
    PWSTR programFiles = nullptr;
    if (SUCCEEDED(SHGetKnownFolderPath(FOLDERID_ProgramFiles, 0, nullptr, &programFiles)) && programFiles) dir = programFiles;
    CoTaskMemFree(programFiles);
    return fs::join(dir, kInstallName) + L".installing";
}

bool isOtherBuild(const std::wstring& exe) {
    if (exe.empty() || !fs::exists(exe)) return false;
    DWORD ignored = 0;
    std::vector<BYTE> info(GetFileVersionInfoSizeW(exe.c_str(), &ignored));
    wchar_t* company = nullptr;
    UINT length = 0;
    return info.empty() || !GetFileVersionInfoW(exe.c_str(), 0, static_cast<DWORD>(info.size()), info.data()) ||
           !VerQueryValueW(info.data(), L"\\StringFileInfo\\040904b0\\CompanyName",
                           reinterpret_cast<void**>(&company), &length) ||
           !company || wcscmp(company, kBuildCompany) != 0;
}

std::wstring otherBuildPath() {
    for (const auto& exe : {serviceExecutable(), serviceExecutable(L"TailRemote"), installedExecutable(HKEY_LOCAL_MACHINE),
                            installedExecutable(HKEY_CURRENT_USER), trayExecutable()}) {
        if (isOtherBuild(exe)) return exe;
    }
    // The name of this build up to 2.5.105.
    const auto old = installedExecutable(HKEY_LOCAL_MACHINE, L"Software\\Lance Version", L"LanceVersion.exe");
    if (!old.empty() && fs::exists(old)) return old;
    return {};
}

std::wstring otherBuildMessage(const std::wstring& path) {
    return i18n::text(L"TailRemote or another build of this program is on this PC:\r\n" + path +
           L"\r\n\r\nBoth use the same settings and port, so only one can be used. "
           L"Close or uninstall it first. If it was installed after this build, run this build's setup "
           L"again afterwards.");
}

} // namespace tv
