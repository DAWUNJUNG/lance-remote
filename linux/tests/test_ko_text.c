#include "../../shared/ko_text.h"

#include <stdio.h>
#include <stdlib.h>

static void fill(const char *pattern, char *out, size_t cap) {
    size_t len = 0;
    for (const char *gap; (gap = strstr(pattern, "{}")); pattern = gap + 2) {
        tr_ko_add(out, cap, &len, pattern, (size_t)(gap - pattern));
        tr_ko_add(out, cap, &len, "7", 1);
    }
    tr_ko_add(out, cap, &len, pattern, strlen(pattern) + 1);
    if (len >= cap) abort();
}

static void check(const char *text, const char *want) {
    char got[8192];
    const bool found = tr_ko_text(text, got, sizeof got);
    if (want ? !found || strcmp(got, want) != 0 : found) {
        fprintf(stderr, "%s\n  gave %s\n  not  %s\n", text, found ? got : "nothing", want ? want : "nothing");
        exit(1);
    }
}

int main(void) {
    /* No entry hides one below it. */
    for (size_t i = 0; i < sizeof tr_ko_table / sizeof tr_ko_table[0]; ++i) {
        char en[8192], ko[8192];
        fill(tr_ko_table[i][0], en, sizeof en);
        fill(tr_ko_table[i][1], ko, sizeof ko);
        check(en, ko);
    }
    check("Displays:   none\n", "화면:       없음\n");
    check("\nHints:\n", "\n참고:\n");
    check("  - left (1920x1080, 60Hz, primary, virtual)", "  - left (1920x1080, 60Hz, 주 화면, 가상 화면)");
    check("Error: Version 2.0.0 did not start, so version 1.0.0 was put back.\n",
          "오류: 2.0.0 버전이 시작되지 않아서 1.0.0 버전으로 되돌렸어요.\n");
    check("Peers:    unavailable (Tailscale isn't installed.)", "내 기기:  볼 수 없어요 (Tailscale이 설치되어 있지 않아요.)");
    check("http://127.0.0.1:7442", NULL);
    check("", NULL);
    check("\n", NULL);
    char small[4];
    if (tr_ko_text("Ready", small, sizeof small)) {
        fputs("wrote past the room it had\n", stderr);
        return 1;
    }
    puts("test_ko_text passed");
    return 0;
}
