/* Mini-harness de testes em host: sem dependências externas. */
#ifndef TEST_HARNESS_H
#define TEST_HARNESS_H

#include <math.h>
#include <stdint.h>
#include <stdio.h>

static int g_checks;
static int g_failures;

#define CHECK(cond) do {                                                     \
    g_checks++;                                                              \
    if (!(cond)) {                                                           \
        g_failures++;                                                        \
        printf("  FAIL %s:%d: %s\n", __FILE__, __LINE__, #cond);             \
    }                                                                        \
} while (0)

#define CHECK_NEAR(actual, expected, tol) do {                               \
    double a_ = (double)(actual), e_ = (double)(expected);                   \
    g_checks++;                                                              \
    if (fabs(a_ - e_) > (double)(tol)) {                                     \
        g_failures++;                                                        \
        printf("  FAIL %s:%d: %s = %.4f, esperado %.4f (+/- %.4f)\n",        \
               __FILE__, __LINE__, #actual, a_, e_, (double)(tol));          \
    }                                                                        \
} while (0)

#define RUN_TEST(fn) do { printf("- %s\n", #fn); fn(); } while (0)

#define TEST_REPORT() do {                                                   \
    printf("%d verificações, %d falhas\n", g_checks, g_failures);            \
    return g_failures ? 1 : 0;                                               \
} while (0)

/* PRNG determinístico (xorshift32) para simulações reprodutíveis. */
static uint32_t g_rng = 0x12345678u;
static inline uint32_t rng_u32(void)
{
    g_rng ^= g_rng << 13;
    g_rng ^= g_rng >> 17;
    g_rng ^= g_rng << 5;
    return g_rng;
}
/* Uniforme em [-1, 1]. */
static inline float rng_sym(void)
{
    return (float)(rng_u32() % 20001u) / 10000.0f - 1.0f;
}

#endif
