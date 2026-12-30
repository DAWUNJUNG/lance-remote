#pragma once
#include <string>

namespace tv {
// Company name in the version resource of every binary built here (Version.rc.in).
inline constexpr wchar_t kBuildCompany[] = L"DAWUNJUNG";

// True when the file exists and carries another company name, such as the upstream TailRemote.
bool isOtherBuild(const std::wstring& exe);

// Path of another TailRemote build that is installed, registered as the service or running for
// this user; empty when there is none. Both builds share the service name, settings and port, so
// nothing may be installed, started or stopped while one is present.
std::wstring otherBuildPath();
std::wstring otherBuildMessage(const std::wstring& path);
}
