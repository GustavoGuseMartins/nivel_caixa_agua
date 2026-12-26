#include "sp_burst.h"
#include "test_harness.h"

#include <string.h>

static sp_burst_config_t cfg(void)
{
    sp_burst_config_t c;
    sp_burst_config_default(&c);
    return c;
}

static void test_clean_burst(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[15];
    for (int i = 0; i < 15; i++) {
        s[i] = 1000;
    }
    sp_burst_result_t r = sp_burst_process(&c, s, 15, 0);
    CHECK(r.status == SP_SENSOR_OK);
    CHECK_NEAR(r.distance_mm, 1000.0, 0.01);
    CHECK_NEAR(r.stddev_mm, 0.0, 0.01);
    CHECK(r.in_range == 15);
}

static void test_spurious_spikes_rejected(void)
{
    sp_burst_config_t c = cfg();
    /* 21 amostras em ~800 mm com 4 reflexões espúrias. */
    uint16_t s[21] = {800, 801, 799, 2500, 800, 802, 798, 800, 120, 801,
                      799, 800, 3900, 800, 801, 799, 800, 1600, 800, 802, 798};
    sp_burst_result_t r = sp_burst_process(&c, s, 21, 0);
    CHECK(r.status == SP_SENSOR_OK);
    CHECK_NEAR(r.distance_mm, 800.0, 1.0);
    CHECK_NEAR(r.median_mm, 800.0, 1.0);
    CHECK(r.stddev_mm < 2.0f);
}

static void test_split_burst_is_not_averaged(void)
{
    sp_burst_config_t c = cfg();
    /* Água a 600 mm e 7 de 15 ecos a 1400 mm: antes saía 957 mm como OK. */
    uint16_t s[15];
    for (int i = 0; i < 15; i++) {
        s[i] = (i % 2) ? 1400 : 600;
    }
    sp_burst_result_t r = sp_burst_process(&c, s, 15, 0);
    CHECK(r.status == SP_SENSOR_OUT_OF_RANGE);
    CHECK(r.no_consensus);
    CHECK(r.distance_mm == 0.0f);
    CHECK(r.in_range == 15);

    /* 11 de 21 passa do mínimo de amostras, mas não é consenso. */
    uint16_t l[21];
    for (int i = 0; i < 21; i++) {
        l[i] = (i % 2) ? 1400 : 600;
    }
    CHECK(sp_burst_process(&c, l, 21, 0).status == SP_SENSOR_OUT_OF_RANGE);

    /* 10 de 15 concordam: vale o eco da maioria. */
    for (int i = 0; i < 15; i++) {
        s[i] = (i % 3 == 0) ? 1400 : 600;
    }
    r = sp_burst_process(&c, s, 15, 0);
    CHECK(r.status == SP_SENSOR_OK && !r.no_consensus);
    CHECK_NEAR(r.distance_mm, 600.0, 0.01);
}

static void test_no_samples_is_timeout(void)
{
    sp_burst_config_t c = cfg();
    sp_burst_result_t r = sp_burst_process(&c, NULL, 0, 0);
    CHECK(r.status == SP_SENSOR_TIMEOUT);
    CHECK(r.distance_mm == 0.0f);
}

static void test_few_samples_is_timeout(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[4] = {1000, 1000, 1000, 1000};
    sp_burst_result_t r = sp_burst_process(&c, s, 4, 0);
    CHECK(r.status == SP_SENSOR_TIMEOUT);
}

static void test_checksum_errors_dominate(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[3] = {1000, 1000, 1000};
    sp_burst_result_t r = sp_burst_process(&c, s, 3, 12);
    CHECK(r.status == SP_SENSOR_CHECKSUM_ERROR);
}

static void test_some_checksum_errors_still_ok(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[15];
    for (int i = 0; i < 15; i++) {
        s[i] = 1200;
    }
    sp_burst_result_t r = sp_burst_process(&c, s, 15, 3);
    CHECK(r.status == SP_SENSOR_OK);
}

static void test_out_of_range_below_blind_zone(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[15];
    for (int i = 0; i < 15; i++) {
        s[i] = 20; /* < 30 mm: água encostando no sensor / transbordo */
    }
    sp_burst_result_t r = sp_burst_process(&c, s, 15, 0);
    CHECK(r.status == SP_SENSOR_OUT_OF_RANGE);
}

static void test_out_of_range_above_max(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[15];
    for (int i = 0; i < 15; i++) {
        s[i] = 4600;
    }
    sp_burst_result_t r = sp_burst_process(&c, s, 15, 0);
    CHECK(r.status == SP_SENSOR_OUT_OF_RANGE);
}

static void test_range_limits_inclusive(void)
{
    sp_burst_config_t c = cfg();
    uint16_t s[10] = {30, 30, 30, 30, 30, 30, 30, 30, 30, 30};
    CHECK(sp_burst_process(&c, s, 10, 0).status == SP_SENSOR_OK);
    for (int i = 0; i < 10; i++) {
        s[i] = 4500;
    }
    CHECK(sp_burst_process(&c, s, 10, 0).status == SP_SENSOR_OK);
}

static void test_agitated_water_simulation(void)
{
    /* Marolas de +/-25 mm, ruído de +/-3 mm e 15 % de picos (reflexões). */
    sp_burst_config_t c = cfg();
    const float truth = 1350.0f;
    float worst = 0.0f;
    for (int trial = 0; trial < 500; trial++) {
        uint16_t s[21];
        for (int i = 0; i < 21; i++) {
            float wave = 25.0f * sinf((float)i * 0.9f + (float)trial);
            float v = truth + wave + 3.0f * rng_sym();
            if (rng_u32() % 100u < 15u) {
                v = 200.0f + (float)(rng_u32() % 4000u);
            }
            s[i] = (uint16_t)v;
        }
        sp_burst_result_t r = sp_burst_process(&c, s, 21, 0);
        CHECK(r.status == SP_SENSOR_OK);
        float err = fabsf(r.distance_mm - truth);
        if (err > worst) {
            worst = err;
        }
    }
    printf("  pior erro com água agitada: %.1f mm\n", worst);
    CHECK(worst < 15.0f);
}

static void test_status_strings(void)
{
    CHECK(strcmp(sp_sensor_status_str(SP_SENSOR_OK), "OK") == 0);
    CHECK(strcmp(sp_sensor_status_str(SP_SENSOR_TIMEOUT), "SENSOR_TIMEOUT") == 0);
    CHECK(strcmp(sp_sensor_status_str(SP_SENSOR_CHECKSUM_ERROR), "CHECKSUM_ERROR") == 0);
    CHECK(strcmp(sp_sensor_status_str(SP_SENSOR_OUT_OF_RANGE), "OUT_OF_RANGE") == 0);
}

int main(void)
{
    RUN_TEST(test_clean_burst);
    RUN_TEST(test_spurious_spikes_rejected);
    RUN_TEST(test_split_burst_is_not_averaged);
    RUN_TEST(test_no_samples_is_timeout);
    RUN_TEST(test_few_samples_is_timeout);
    RUN_TEST(test_checksum_errors_dominate);
    RUN_TEST(test_some_checksum_errors_still_ok);
    RUN_TEST(test_out_of_range_below_blind_zone);
    RUN_TEST(test_out_of_range_above_max);
    RUN_TEST(test_range_limits_inclusive);
    RUN_TEST(test_agitated_water_simulation);
    RUN_TEST(test_status_strings);
    TEST_REPORT();
}
