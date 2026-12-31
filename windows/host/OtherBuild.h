#pragma once
#include <string>

namespace tv {
// Company name in the version resource of every binary built here (Version.rc.in).
inline constexpr wchar_t kBuildCompany[] = L"DAWUNJUNG";

// Folder, shortcut, service and registry entries of this build.
inline constexpr wchar_t kInstallName[] = L"Lance Version";
inline constexpr wchar_t kInstallKey[] = L"Software\\Lance Version";
inline constexpr wchar_t kUninstallKey[] =
    L"Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Lance Version";

// Program of our registered service, or of the one with that name; empty when there is none.
std::wstring serviceExecutable(const wchar_t* service = kInstallName);

// Held while a setup or a repair changes the installation; see fs::lockInstallation().
std::wstring installLockPath();

// True when the file exists and carries another company name, such as the upstream TailRemote.
bool isOtherBuild(const std::wstring& exe);

// Path of the upstream TailRemote or another build that is installed, registered as the service or running for
// this user; empty when there is none. They share the settings and the port, so
// nothing may be installed, started or stopped while one is present.
std::wstring otherBuildPath();
std::wstring otherBuildMessage(const std::wstring& path);
}
