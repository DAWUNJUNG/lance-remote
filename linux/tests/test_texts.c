#include "../../shared/texts.h"

#include <stdio.h>
#include <stdlib.h>

static void fill(const char *pattern, char *out, size_t cap) {
    size_t len = 0;
    for (const char *gap; (gap = strstr(pattern, "{}")); pattern = gap + 2) {
        tr_text_add(out, cap, &len, pattern, (size_t)(gap - pattern));
        tr_text_add(out, cap, &len, "7", 1);
    }
    tr_text_add(out, cap, &len, pattern, strlen(pattern) + 1);
    if (len >= cap) abort();
}

static int parts(const char *text) {
    int n = 0;
    for (; (text = strstr(text, "{}")); text += 2) ++n;
    return n;
}

/* U+AC00..U+D7A3 in UTF-8 */
static bool hangul(const char *text) {
    for (const unsigned char *c = (const unsigned char *)text; *c; ++c)
        if ((c[0] == 0xEA && c[1] >= 0xB0) || c[0] == 0xEB || c[0] == 0xEC || (c[0] == 0xED && c[1] < 0x9F)) return true;
    return false;
}

static void check(const char *lang, const char *text, const char *want) {
    char got[8192];
    const bool found = tr_text_in(lang, text, got, sizeof got);
    if (want ? !found || strcmp(got, want) != 0 : found) {
        fprintf(stderr, "%s\n  gave %s\n  not  %s\n", text, found ? got : "nothing", want ? want : "nothing");
        exit(1);
    }
}

int main(void) {
    static const char *const langs[] = {"ko", "ja", "zh-Hans", "zh-Hant"};
    for (size_t i = 0; i < sizeof tr_text_table / sizeof tr_text_table[0]; ++i) {
        const char *const *row = tr_text_table[i];
        if (!row[1] || !row[2] != !row[3] || !row[3] != !row[4]) {
            fprintf(stderr, "%s\n  has only some of the languages\n", row[0]);
            return 1;
        }
        for (int l = 1; l < 5 && row[l]; ++l) {
            /* No entry hides one below it, and none loses a part. */
            char en[8192], to[8192];
            fill(row[0], en, sizeof en);
            fill(row[l], to, sizeof to);
            check(langs[l - 1], en, to);
            if (parts(row[0]) != parts(row[l]) || (l > 1 && hangul(row[l]))) {
                fprintf(stderr, "%s\n  is wrong in %s: %s\n", row[0], langs[l - 1], row[l]);
                return 1;
            }
        }
    }
    check("ja", "Tailscale command failed: Tailscale isn't installed.",
          "Tailscale のコマンドを実行できませんでした：Tailscale がインストールされていません。");
    check("zh-Hant", "Usage: lance-version", NULL);
    check("en", "Ready", NULL);
    check("de", "Ready", NULL);
    check("ko", "Displays:   none\n", "화면:       없음\n");
    check("ko", "\nHints:\n", "\n참고:\n");
    check("ko", "  - left (1920x1080, 60Hz, primary, virtual)", "  - left (1920x1080, 60Hz, 주 모니터, 가상 모니터)");
    check("ko", "Error: Version 2.0.0 did not start, so version 1.0.0 was put back.\n",
          "오류: 2.0.0 버전이 시작되지 않아서 1.0.0 버전으로 되돌렸어요.\n");
    check("ko", "Peers:    unavailable (Tailscale isn't installed.)", "내 기기:  볼 수 없어요 (Tailscale이 설치되어 있지 않아요.)");
    check("ko", "http://127.0.0.1:7442", NULL);
    check("ko", "", NULL);
    check("ko", "\n", NULL);
    char small[4];
    if (tr_text_in("ko", "Ready", small, sizeof small)) {
        fputs("wrote past the room it had\n", stderr);
        return 1;
    }
    puts("test_texts passed");
    return 0;
}
