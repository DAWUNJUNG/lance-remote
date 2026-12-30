#pragma once
#include <string>

namespace tv {
// Company name in the version resource of every binary built here (Version.rc.in).
inline constexpr wchar_t kBuildCompany[] = L"DAWUNJUNG";

// Our own folder, shortcut and registry entries: the setup of the upstream TailRemote does not know
// this build and overwrites whatever it finds under its own name. It still takes over the service,
// which otherBuildPath() then reports.
inline constexpr wchar_t kInstallName[] = L"TailRemote DAWUNJUNG";
inline constexpr wchar_t kInstallKey[] = L"Software\\TailRemote DAWUNJUNG";
inline constexpr wchar_t kUninstallKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\TailRemote DAWUNJUNG";

// Program of the registered TailRemote service; empty when there is none.
std::wstring serviceExecutable();

// Held while a setup or a repair changes the installation; see fs::lockInstallation().
std::wstring installLockPath();

// True when the file exists and carries another company name, such as the upstream TailRemote.
bool isOtherBuild(const std::wstring& exe);

// Path of another TailRemote build that is installed, registered as the service or running for
// this user; empty when there is none. Both builds share the service name, settings and port, so
// nothing may be installed, started or stopped while one is present.
std::wstring otherBuildPath();
std::wstring otherBuildMessage(const std::wstring& path);
}
