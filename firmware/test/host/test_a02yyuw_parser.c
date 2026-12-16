#include "a02yyuw_parser.h"
#include "test_harness.h"

#include <string.h>

/* Alimenta um buffer e coleta frames válidos. */
static int feed_all(a02_parser_t *p, const uint8_t *data, size_t n, uint16_t *out, int max_out)
{
    int got = 0;
    for (size_t i = 0; i < n; i++) {
        uint16_t mm;
        if (a02_parser_feed(p, data[i], &mm) == A02_PARSE_FRAME && got < max_out) {
            out[got++] = mm;
        }
    }
    return got;
}

static void test_valid_frame(void)
{
    a02_parser_t p;
    a02_parser_reset(&p);
    /* 0x01A4 = 420 mm; SUM = (0xFF + 0x01 + 0xA4) & 0xFF = 0xA4 */
    const uint8_t f[] = {0xFF, 0x01, 0xA4, 0xA4};
    uint16_t out[4];
    CHECK(feed_all(&p, f, sizeof f, out, 4) == 1);
    CHECK(out[0] == 420);
    CHECK(p.frames_ok == 1);
    CHECK(p.checksum_errors == 0);
}

static void test_encode_roundtrip(void)
{
    const uint16_t values[] = {30, 255, 256, 420, 1000, 4500, 0x11FF};
    for (size_t i = 0; i < sizeof values / sizeof values[0]; i++) {
        uint8_t f[4];
        a02_frame_encode(values[i], f);
        a02_parser_t p;
        a02_parser_reset(&p);
        uint16_t out[1];
        CHECK(feed_all(&p, f, 4, out, 1) == 1);
        CHECK(out[0] == values[i]);
    }
}

static void test_invalid_checksum(void)
{
    a02_parser_t p;
    a02_parser_reset(&p);
    const uint8_t f[] = {0xFF, 0x01, 0xA4, 0x00};
    uint16_t out[4];
    CHECK(feed_all(&p, f, sizeof f, out, 4) == 0);
    CHECK(p.checksum_errors == 1);
    CHECK(p.frames_ok == 0);
}

static void test_leading_garbage_and_resync(void)
{
    a02_parser_t p;
    a02_parser_reset(&p);
    uint8_t stream[32];
    size_t n = 0;
    stream[n++] = 0x12;
    stream[n++] = 0x34;
    stream[n++] = 0xFF; /* header falso */
    stream[n++] = 0x99;
    a02_frame_encode(1500, &stream[n]);
    n += 4;
    a02_frame_encode(1501, &stream[n]);
    n += 4;

    uint16_t out[4];
    int got = feed_all(&p, stream, n, out, 4);
    CHECK(got == 2);
    CHECK(out[0] == 1500);
    CHECK(out[1] == 1501);
}

static void test_ff_inside_data(void)
{
    /* DATA_L = 0xFF (ex.: 511 mm = 0x01FF) e SUM pode ser 0xFF. */
    uint8_t stream[16];
    a02_frame_encode(0x01FF, stream);
    a02_frame_encode(0x01FF, stream + 4);
    a02_parser_t p;
    a02_parser_reset(&p);
    uint16_t out[4];
    CHECK(feed_all(&p, stream, 8, out, 4) == 2);
    CHECK(out[0] == 511 && out[1] == 511);

    /* Começando no meio de um frame com 0xFF nos dados: o parser deve
     * ressincronizar e ainda recuperar o frame seguinte. */
    a02_parser_reset(&p);
    uint8_t mid[12];
    a02_frame_encode(0x01FF, mid);      /* FF 01 FF FF */
    a02_frame_encode(800, mid + 4);
    a02_frame_encode(801, mid + 8);
    int got = feed_all(&p, mid + 2, 10, out, 4); /* começa em "FF FF ..." */
    CHECK(got >= 1);
    CHECK(out[got - 1] == 801);
}

static void test_corrupted_byte_mid_stream(void)
{
    uint8_t stream[12];
    a02_frame_encode(900, stream);
    a02_frame_encode(901, stream + 4);
    a02_frame_encode(902, stream + 8);
    stream[5] ^= 0x10; /* corrompe DATA_H do segundo frame */

    a02_parser_t p;
    a02_parser_reset(&p);
    uint16_t out[4];
    int got = feed_all(&p, stream, sizeof stream, out, 4);
    CHECK(got == 2);
    CHECK(out[0] == 900);
    CHECK(out[1] == 902);
    CHECK(p.checksum_errors >= 1);
}

static void test_byte_by_byte_split(void)
{
    a02_parser_t p;
    a02_parser_reset(&p);
    uint8_t f[4];
    a02_frame_encode(2222, f);
    uint16_t mm = 0;
    CHECK(a02_parser_feed(&p, f[0], &mm) == A02_PARSE_NONE);
    CHECK(a02_parser_feed(&p, f[1], &mm) == A02_PARSE_NONE);
    CHECK(a02_parser_feed(&p, f[2], &mm) == A02_PARSE_NONE);
    CHECK(a02_parser_feed(&p, f[3], &mm) == A02_PARSE_FRAME);
    CHECK(mm == 2222);
    CHECK(p.bytes_received == 4);
}

int main(void)
{
    RUN_TEST(test_valid_frame);
    RUN_TEST(test_encode_roundtrip);
    RUN_TEST(test_invalid_checksum);
    RUN_TEST(test_leading_garbage_and_resync);
    RUN_TEST(test_ff_inside_data);
    RUN_TEST(test_corrupted_byte_mid_stream);
    RUN_TEST(test_byte_by_byte_split);
    TEST_REPORT();
}
