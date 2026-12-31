#include "host/tr_update.h"
#include "ko_text.h"

#include <stdarg.h>
#include <stdio.h>

const char *tr_ko(const char *text, char *buf, size_t cap) {
    const bool korean = text && strcmp(tr_update_notes_locale(), "ko") == 0;
    return korean && tr_ko_text(text, buf, cap) ? buf : text;
}

__attribute__((format(printf, 2, 3)))
int tr_say(FILE *stream, const char *format, ...) {
    char text[8192], ko[8192];
    va_list args, again;
    va_start(args, format);
    va_copy(again, args);
    const int n = vsnprintf(text, sizeof text, format, args);
    const int out = n >= 0 && (size_t)n < sizeof text ? fputs(tr_ko(text, ko, sizeof ko), stream)
                                                      : vfprintf(stream, format, again);
    va_end(again);
    va_end(args);
    return out < 0 ? out : n;
}
