#include "a02yyuw_parser.h"

#include <string.h>

void a02_parser_reset(a02_parser_t *p)
{
    if (p) {
        memset(p, 0, sizeof(*p));
    }
}

static uint8_t checksum(uint8_t h, uint8_t l)
{
    return (uint8_t)((A02YYUW_HEADER + h + l) & 0xFFu);
}

void a02_frame_encode(uint16_t distance_mm, uint8_t out[A02YYUW_FRAME_LEN])
{
    out[0] = A02YYUW_HEADER;
    out[1] = (uint8_t)(distance_mm >> 8);
    out[2] = (uint8_t)(distance_mm & 0xFFu);
    out[3] = checksum(out[1], out[2]);
}

/* Descarta o primeiro byte e realinha no próximo 0xFF da janela. */
static void resync(a02_parser_t *p)
{
    uint8_t i = 1;
    while (i < p->len && p->buf[i] != A02YYUW_HEADER) {
        i++;
    }
    p->len = (uint8_t)(p->len - i);
    memmove(p->buf, p->buf + i, p->len);
}

a02_parse_result_t a02_parser_feed(a02_parser_t *p, uint8_t byte, uint16_t *out_mm)
{
    p->bytes_received++;

    if (p->len == 0 && byte != A02YYUW_HEADER) {
        return A02_PARSE_NONE; /* fora de sincronismo */
    }
    p->buf[p->len++] = byte;
    if (p->len < A02YYUW_FRAME_LEN) {
        return A02_PARSE_NONE;
    }

    if (p->buf[3] == checksum(p->buf[1], p->buf[2])) {
        uint16_t mm = (uint16_t)(((uint16_t)p->buf[1] << 8) | p->buf[2]);
        p->len = 0;
        p->frames_ok++;
        if (out_mm) {
            *out_mm = mm;
        }
        return A02_PARSE_FRAME;
    }

    p->checksum_errors++;
    resync(p);
    return A02_PARSE_CHECKSUM_ERROR;
}
