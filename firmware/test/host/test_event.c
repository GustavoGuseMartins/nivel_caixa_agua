#include "sp_event.h"
#include "test_harness.h"

static void test_low_level_fires_once_with_hysteresis(void)
{
    sp_event_config_t c;
    sp_event_config_default(&c); /* 20 % / histerese 5 % / queda desativada */
    sp_event_state_t s;
    sp_event_init(&s);

    CHECK(sp_event_update(&s, &c, 0, 60.0f) == SP_EVT_NONE);
    CHECK(sp_event_update(&s, &c, 60, 21.0f) == SP_EVT_NONE);
    CHECK(sp_event_update(&s, &c, 120, 19.5f) == SP_EVT_LOW_LEVEL);
    /* Oscilando em torno do limiar: não repete. */
    CHECK(sp_event_update(&s, &c, 180, 20.5f) == SP_EVT_NONE);
    CHECK(sp_event_update(&s, &c, 240, 19.0f) == SP_EVT_NONE);
    CHECK(sp_event_update(&s, &c, 300, 24.9f) == SP_EVT_NONE);
    /* Rearma acima de 25 %. */
    CHECK(sp_event_update(&s, &c, 360, 25.0f) == SP_EVT_LOW_LEVEL_CLEARED);
    CHECK(sp_event_update(&s, &c, 420, 18.0f) == SP_EVT_LOW_LEVEL);
}

static void test_low_level_already_low_at_boot(void)
{
    sp_event_config_t c;
    sp_event_config_default(&c);
    sp_event_state_t s;
    sp_event_init(&s);
    CHECK(sp_event_update(&s, &c, 0, 5.0f) == SP_EVT_LOW_LEVEL);
}

static void test_rapid_drop_disabled_by_default(void)
{
    sp_event_config_t c;
    sp_event_config_default(&c);
    sp_event_state_t s;
    sp_event_init(&s);
    CHECK(sp_event_update(&s, &c, 0, 90.0f) == SP_EVT_NONE);
    CHECK(sp_event_update(&s, &c, 60, 40.0f) == SP_EVT_NONE);
}

static void test_rapid_drop_within_window(void)
{
    sp_event_config_t c;
    sp_event_config_default(&c);
    c.low_threshold_pct = 0.0f; /* isola o teste */
    c.drop_threshold_pct = 10.0f;
    c.drop_window_s = 1800;
    sp_event_state_t s;
    sp_event_init(&s);

    uint32_t t = 0;
    CHECK(sp_event_update(&s, &c, t, 80.0f) == SP_EVT_NONE);
    for (int i = 0; i < 5; i++) {
        t += 60;
        CHECK(sp_event_update(&s, &c, t, 80.0f - 1.5f * (float)(i + 1)) == SP_EVT_NONE);
    }
    t += 60;
    CHECK(sp_event_update(&s, &c, t, 69.5f) == SP_EVT_RAPID_DROP);
    /* Continua caindo devagar: não dispara de novo imediatamente. */
    t += 60;
    CHECK(sp_event_update(&s, &c, t, 69.0f) == SP_EVT_NONE);
}

static void test_slow_drop_outside_window_ignored(void)
{
    sp_event_config_t c;
    sp_event_config_default(&c);
    c.low_threshold_pct = 0.0f;
    c.drop_threshold_pct = 10.0f;
    c.drop_window_s = 1800;
    sp_event_state_t s;
    sp_event_init(&s);

    /* Queda de 1 % a cada 10 min: 10 % só em 100 min, fora da janela de 30 min. */
    uint32_t flags = 0;
    for (int i = 0; i <= 20; i++) {
        flags |= sp_event_update(&s, &c, (uint32_t)i * 600u, 90.0f - (float)i);
    }
    CHECK(flags == SP_EVT_NONE);
}

static void test_rapid_drop_covers_window_at_any_rate(void)
{
    /* Queda de 12 % ao longo de 27 min, medindo a cada 15, 30, 60 e 300 s:
     * 32 leituras a cada 15 s cobririam só 8 min. */
    const uint32_t steps[] = {15, 30, 60, 300};
    for (int k = 0; k < 4; k++) {
        sp_event_config_t c;
        sp_event_config_default(&c);
        c.low_threshold_pct = 0.0f;
        c.drop_threshold_pct = 10.0f;
        c.drop_window_s = 1800;
        sp_event_state_t s;
        sp_event_init(&s);
        uint32_t flags = 0;
        for (uint32_t t = 0; t <= 1620; t += steps[k]) {
            flags |= sp_event_update(&s, &c, t, 90.0f - 12.0f * (float)t / 1620.0f);
        }
        CHECK(flags == SP_EVT_RAPID_DROP);
    }
}

int main(void)
{
    RUN_TEST(test_low_level_fires_once_with_hysteresis);
    RUN_TEST(test_low_level_already_low_at_boot);
    RUN_TEST(test_rapid_drop_disabled_by_default);
    RUN_TEST(test_rapid_drop_within_window);
    RUN_TEST(test_rapid_drop_covers_window_at_any_rate);
    RUN_TEST(test_slow_drop_outside_window_ignored);
    TEST_REPORT();
}
