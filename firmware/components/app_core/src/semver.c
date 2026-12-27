#include "semver.h"

#include <ctype.h>
#include <stdbool.h>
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

/* Um identificador do pré-lançamento ("beta", "10"); avança *p até depois do ponto. */
static size_t next_ident(const char **p, const char *end, const char **id)
{
    *id = *p;
    while (*p < end && **p != '.') {
        (*p)++;
    }
    size_t n = (size_t)(*p - *id);
    if (*p < end) {
        (*p)++;
    }
    return n;
}

static bool is_numeric(const char *s, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        if (!isdigit((unsigned char)s[i])) {
            return false;
        }
    }
    return n > 0;
}

static int sign(int r)
{
    return (r > 0) - (r < 0);
}

/* Regra 11 do SemVer: identificadores numéricos comparam como número e valem
 * menos que os alfanuméricos; se um é prefixo do outro, o mais curto é menor. */
static int compare_pre(const semver_t *a, const semver_t *b)
{
    const char *pa = a->pre, *ea = a->pre + a->pre_len;
    const char *pb = b->pre, *eb = b->pre + b->pre_len;
    while (pa < ea && pb < eb) {
        const char *ia, *ib;
        size_t na = next_ident(&pa, ea, &ia);
        size_t nb = next_ident(&pb, eb, &ib);
        bool da = is_numeric(ia, na), db = is_numeric(ib, nb);
        if (da != db) {
            return da ? -1 : 1;
        }
        if (da) {
            while (na > 1 && *ia == '0') {
                ia++;
                na--;
            }
            while (nb > 1 && *ib == '0') {
                ib++;
                nb--;
            }
            if (na != nb) {
                return na < nb ? -1 : 1;
            }
        }
        int r = strncmp(ia, ib, na < nb ? na : nb);
        if (r != 0) {
            return sign(r);
        }
        if (na != nb) {
            return na < nb ? -1 : 1;
        }
    }
    return (pa < ea) - (pb < eb);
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
        *cmp = compare_pre(&va, &vb);
    }
    return 0;
}
