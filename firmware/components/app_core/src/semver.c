#include "semver.h"

#include <ctype.h>
#include <stdint.h>
#include <string.h>

typedef struct {
    uint32_t    num[3];
    const char *pre;     /* aponta para depois do '-' ou NULL */
    size_t      pre_len;
} semver_t;

static int parse(const char *s, semver_t *v)
{
    memset(v, 0, sizeof(*v));
    if (!s) {
        return -1;
    }
    if (*s == 'v') {
        s++;
    }
    for (int i = 0; i < 3; i++) {
        if (!isdigit((unsigned char)*s)) {
            return -1;
        }
        uint32_t n = 0;
        while (isdigit((unsigned char)*s)) {
            n = n * 10u + (uint32_t)(*s - '0');
            s++;
        }
        v->num[i] = n;
        if (i < 2) {
            if (*s != '.') {
                return -1;
            }
            s++;
        }
    }
    if (*s == '-') {
        s++;
        v->pre = s;
        while (*s && *s != '+') {
            s++;
        }
        v->pre_len = (size_t)(s - v->pre);
        if (v->pre_len == 0) {
            return -1;
        }
    }
    if (*s == '+') {
        return 0; /* build metadata ignorada */
    }
    return *s == '\0' ? 0 : -1;
}

int semver_compare(const char *a, const char *b, int *cmp)
{
    semver_t va, vb;
    if (parse(a, &va) != 0 || parse(b, &vb) != 0 || !cmp) {
        return -1;
    }
    for (int i = 0; i < 3; i++) {
        if (va.num[i] != vb.num[i]) {
            *cmp = va.num[i] < vb.num[i] ? -1 : 1;
            return 0;
        }
    }
    if (!va.pre && !vb.pre) {
        *cmp = 0;
    } else if (!va.pre) {
        *cmp = 1;
    } else if (!vb.pre) {
        *cmp = -1;
    } else {
        size_t n = va.pre_len < vb.pre_len ? va.pre_len : vb.pre_len;
        int r = strncmp(va.pre, vb.pre, n);
        if (r == 0) {
            r = (va.pre_len > vb.pre_len) - (va.pre_len < vb.pre_len);
        }
        *cmp = (r > 0) - (r < 0);
    }
    return 0;
}
