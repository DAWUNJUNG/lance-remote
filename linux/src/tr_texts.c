#include "host/tr_update.h"
#include "texts.h"

#include <stdarg.h>
#include <stdio.h>

const char *tr_text(const char *text, char *buf, size_t cap) {
    return text && tr_text_in(tr_update_notes_locale(), text, buf, cap) ? buf : text;
}

__attribute__((format(printf, 2, 3)))
int tr_say(FILE *stream, const char *format, ...) {
    char text[8192], ko[8192];
    va_list args, again;
    va_start(args, format);
    va_copy(again, args);
    const int n = vsnprintf(text, sizeof text, format, args);
    const bool fits = n >= 0 && (size_t)n < sizeof text;
    /* A terminal speaks English or Korean; the other languages are for the windows. */
    const bool korean = fits && strcmp(tr_update_notes_locale(), "ko") == 0;
    const int out = fits ? fputs(korean ? tr_text(text, ko, sizeof ko) : text, stream)
                         : vfprintf(stream, format, again);
    va_end(again);
    va_end(args);
    return out < 0 ? out : n;
}
