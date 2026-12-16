#include "sp_temporal.h"
#include "test_harness.h"

static void test_ema_first_sample_initializes(void)
{
    sp_ema_t f;
    sp_ema_init(&f, 0.3f, 0.0f, 0);
    CHECK_NEAR(sp_ema_update(&f, 1000.0f), 1000.0, 1e-3);
    CHECK_NEAR(sp_ema_update(&f, 1100.0f), 1030.0, 1e-3);
}

static void test_ema_smooths_noise(void)
{
    sp_ema_t f;
    sp_ema_init(&f, 0.2f, 0.0f, 0);
    float out = 0.0f;
    for (int i = 0; i < 200; i++) {
        out = sp_ema_update(&f, 900.0f + 10.0f * rng_sym());
    }
    CHECK_NEAR(out, 900.0, 5.0);
}

static void test_ema_jump_requires_confirmation(void)
{
    sp_ema_t f;
    sp_ema_init(&f, 0.1f, 50.0f, 2);
    sp_ema_update(&f, 1000.0f);
    /* Um pico isolado não move a estimativa. */
    CHECK_NEAR(sp_ema_update(&f, 600.0f), 1000.0, 1e-3);
    CHECK_NEAR(sp_ema_update(&f, 1000.0f), 1000.0, 1e-3);
    /* Salto sustentado (caixa enchendo) reinicia na nova medida. */
    sp_ema_update(&f, 700.0f);
    CHECK_NEAR(sp_ema_update(&f, 700.0f), 700.0, 1e-3);
}

static void test_kalman_converges(void)
{
    sp_kalman1d_t k;
    sp_kalman1d_init(&k, 0.01f, 4.0f, 0.0f, 0);
    float out = 0.0f;
    for (int i = 0; i < 100; i++) {
        out = sp_kalman1d_update(&k, 1500.0f + 15.0f * rng_sym(), 75.0f, 60.0f);
    }
    CHECK_NEAR(out, 1500.0, 6.0);
    CHECK(k.p < 75.0f);
}

static void test_kalman_tracks_slow_drain(void)
{
    /* Consumo lento: 1 mm por minuto durante 2 h, medição a cada 60 s. */
    sp_kalman1d_t k;
    sp_kalman1d_init(&k, 0.5f, 4.0f, 0.0f, 0);
    float truth = 800.0f, out = 0.0f;
    for (int i = 0; i < 120; i++) {
        truth += 1.0f;
        out = sp_kalman1d_update(&k, truth + 5.0f * rng_sym(), 25.0f, 60.0f);
    }
    printf("  atraso no esvaziamento lento: %.1f mm\n", truth - out);
    CHECK_NEAR(out, truth, 10.0);
}

static void test_kalman_jump_reset_on_fill(void)
{
    sp_kalman1d_t k;
    sp_kalman1d_init(&k, 0.01f, 4.0f, 60.0f, 2);
    for (int i = 0; i < 20; i++) {
        sp_kalman1d_update(&k, 1800.0f, 9.0f, 60.0f);
    }
    /* Pico único: ignorado. */
    CHECK_NEAR(sp_kalman1d_update(&k, 500.0f, 9.0f, 60.0f), 1800.0, 1.0);
    CHECK_NEAR(sp_kalman1d_update(&k, 1800.0f, 9.0f, 60.0f), 1800.0, 1.0);
    /* Enchimento rápido confirmado em 2 leituras. */
    sp_kalman1d_update(&k, 1500.0f, 9.0f, 60.0f);
    CHECK_NEAR(sp_kalman1d_update(&k, 1490.0f, 9.0f, 60.0f), 1490.0, 1e-3);
}

static void test_kalman_negative_dt_is_safe(void)
{
    sp_kalman1d_t k;
    sp_kalman1d_init(&k, 1.0f, 4.0f, 0.0f, 0);
    sp_kalman1d_update(&k, 1000.0f, 4.0f, 0.0f);
    float out = sp_kalman1d_update(&k, 1002.0f, 4.0f, -10.0f);
    CHECK(out >= 1000.0f && out <= 1002.0f);
}

int main(void)
{
    RUN_TEST(test_ema_first_sample_initializes);
    RUN_TEST(test_ema_smooths_noise);
    RUN_TEST(test_ema_jump_requires_confirmation);
    RUN_TEST(test_kalman_converges);
    RUN_TEST(test_kalman_tracks_slow_drain);
    RUN_TEST(test_kalman_jump_reset_on_fill);
    RUN_TEST(test_kalman_negative_dt_is_safe);
    TEST_REPORT();
}
