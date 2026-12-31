/* People read their own language. The programs themselves keep English: error texts are
 * compared and sent to viewers. Include this last; it also covers printf, fprintf and puts. */
#pragma once

#include <stddef.h>
#include <stdio.h>

/* The translation of text in buf, or text itself. */
const char *tr_text(const char *text, char *buf, size_t cap);

int tr_say(FILE *stream, const char *format, ...) __attribute__((format(printf, 2, 3)));

#define printf(...) tr_say(stdout, __VA_ARGS__)
#define fprintf(...) tr_say(__VA_ARGS__)
#define puts(text) tr_say(stdout, "%s\n", text)
