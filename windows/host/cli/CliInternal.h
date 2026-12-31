#pragma once
#include "Json.h"
#include <cstdio>
#include <optional>
#include <string>

namespace tv::cli {
// printf in the language of the person at the console.
void say(std::FILE* stream, const char* format, ...);
int fail(const std::string& msg);
std::optional<JsonDoc> fetchStatus();
int emitStatus(const JsonDoc& statusDoc, bool includePeers);
int runStatus();
int runStart();
int runStop();
} // namespace tv::cli
