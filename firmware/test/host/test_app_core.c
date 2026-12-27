#include <string.h>

#include "backoff.h"
#include "button_fsm.h"
#include "dev_config.h"
#include "report_sched.h"
#include "semver.h"
#include "sp_event.h"
#include "telemetry.h"
#include "recovery.h"
#include "test_harness.h"

/* ------------------------------ backoff --------------------------------- */

static void test_backoff_doubles_and_caps(void)
{
    backoff_t b;
    backoff_init(&b, 1000, 300000, 0);
    CHECK(backoff_next_ms(&b, 0) == 1000);
    CHECK(backoff_next_ms(&b, 0) == 2000);
    CHECK(backoff_next_ms(&b, 0) == 4000);
    for (int i = 0; i < 50; i++) {
        backoff_next_ms(&b, 0);
    }
    CHECK(backoff_next_ms(&b, 0) == 300000);
    backoff_reset(&b);
    CHECK(backoff_next_ms(&b, 0) == 1000);
}

static void test_backoff_jitter_bounds(void)
{
    backoff_t b;
    backoff_init(&b, 10000, 10000, 20);
    uint32_t lo = UINT32_MAX, hi = 0;
    for (int i = 0; i < 2000; i++) {
        uint32_t d = backoff_next_ms(&b, rng_u32());
        lo = d < lo ? d : lo;
        hi = d > hi ? d : hi;
    }
    CHECK(lo >= 8000 && lo < 8300);
    CHECK(hi <= 12000 && hi > 11700);
}

/* ------------------------------ botão ----------------------------------- */

static button_event_t hold(button_fsm_t *f, uint32_t *t, bool pressed, uint32_t ms,
                           button_event_t *seen, int *n_seen)
{
    button_event_t last = BTN_EVT_NONE;
    for (uint32_t i = 0; i < ms; i += 20) {
        *t += 20;
        button_event_t e = button_fsm_update(f, *t, pressed);
        if (e != BTN_EVT_NONE) {
            last = e;
            if (seen && *n_seen < 16) {
                seen[(*n_seen)++] = e;
            }
        }
    }
    return last;
}

static button_event_t press_for(uint32_t ms, button_event_t *seen, int *n_seen)
{
    button_fsm_config_t c;
    button_fsm_config_default(&c);
    button_fsm_t f;
    uint32_t t = 0;
    button_fsm_init(&f, &c, t, false);
    hold(&f, &t, false, 100, NULL, NULL);
    hold(&f, &t, true, ms, seen, n_seen);
    return hold(&f, &t, false, 200, seen, n_seen);
}

static void test_button_actions_by_duration(void)
{
    int n = 0;
    button_event_t seen[16];
    CHECK(press_for(500, NULL, &n) == BTN_EVT_SHORT_PRESS);
    CHECK(press_for(3500, NULL, &n) == BTN_EVT_ACTION_PAIRING);
    CHECK(press_for(6000, NULL, &n) == BTN_EVT_ACTION_SLEEP);
    n = 0;
    CHECK(press_for(11000, seen, &n) == BTN_EVT_ACTION_FACTORY_RESET);
    CHECK(n == 5);
    CHECK(seen[0] == BTN_EVT_PRESSED);
    CHECK(seen[1] == BTN_EVT_HOLD_PAIRING);
    CHECK(seen[2] == BTN_EVT_HOLD_SLEEP);
    CHECK(seen[3] == BTN_EVT_HOLD_RESET);
    CHECK(seen[4] == BTN_EVT_ACTION_FACTORY_RESET);
}

static void test_button_debounce(void)
{
    button_fsm_config_t c;
    button_fsm_config_default(&c);
    button_fsm_t f;
    button_fsm_init(&f, &c, 0, false);
    /* Ruído: alterna a cada 10 ms por 200 ms, nunca estável por 30 ms. */
    uint32_t t = 0;
    int events = 0;
    for (int i = 0; i < 20; i++) {
        t += 10;
        events += button_fsm_update(&f, t, (i % 2) == 0) != BTN_EVT_NONE;
    }
    CHECK(events == 0);
}

static void test_button_held_at_boot_is_ignored(void)
{
    button_fsm_config_t c;
    button_fsm_config_default(&c);
    button_fsm_t f;
    uint32_t t = 0;
    button_fsm_init(&f, &c, t, true); /* toque que acordou do Deep Sleep */
    int n = 0;
    button_event_t seen[16];
    hold(&f, &t, true, 12000, seen, &n);
    hold(&f, &t, false, 200, seen, &n);
    CHECK(n == 0);
    /* Próximo toque funciona normalmente. */
    hold(&f, &t, true, 3500, NULL, NULL);
    CHECK(hold(&f, &t, false, 200, NULL, NULL) == BTN_EVT_ACTION_PAIRING);
}

/* ------------------------- agendamento de envio -------------------------- */

static report_cfg_t rcfg(float deadband)
{
    report_cfg_t c = {.report_interval_s = 600, .heartbeat_s = 1800, .min_gap_s = 60,
                      .deadband_pct = deadband};
    return c;
}

static void test_report_first_and_periodic(void)
{
    report_cfg_t c = rcfg(0);
    report_state_t s = {0};
    CHECK(report_decide(&c, &s, 0, SP_SENSOR_OK, 50, 0) == REPORT_FIRST);
    report_mark_sent(&s, 0, SP_SENSOR_OK, 50);
    CHECK(report_decide(&c, &s, 60, SP_SENSOR_OK, 50, 0) == REPORT_NONE);
    CHECK(report_decide(&c, &s, 599, SP_SENSOR_OK, 50, 0) == REPORT_NONE);
    CHECK(report_decide(&c, &s, 600, SP_SENSOR_OK, 50, 0) == REPORT_PERIODIC);
}

static void test_report_critical_is_immediate(void)
{
    report_cfg_t c = rcfg(0);
    report_state_t s = {0};
    report_mark_sent(&s, 1000, SP_SENSOR_OK, 25);
    CHECK(report_decide(&c, &s, 1010, SP_SENSOR_OK, 19, SP_EVT_LOW_LEVEL) == REPORT_CRITICAL);
    CHECK(report_decide(&c, &s, 1010, SP_SENSOR_OK, 19, SP_EVT_RAPID_DROP) == REPORT_CRITICAL);
}

static void test_report_status_change_with_gap(void)
{
    report_cfg_t c = rcfg(0);
    report_state_t s = {0};
    report_mark_sent(&s, 1000, SP_SENSOR_OK, 50);
    CHECK(report_decide(&c, &s, 1030, SP_SENSOR_TIMEOUT, 0, 0) == REPORT_NONE);
    CHECK(report_decide(&c, &s, 1060, SP_SENSOR_TIMEOUT, 0, 0) == REPORT_STATUS_CHANGE);
}

static void test_report_deadband_and_heartbeat(void)
{
    report_cfg_t c = rcfg(1.0f);
    report_state_t s = {0};
    report_mark_sent(&s, 0, SP_SENSOR_OK, 50.0f);
    CHECK(report_decide(&c, &s, 600, SP_SENSOR_OK, 50.5f, 0) == REPORT_NONE);
    CHECK(report_decide(&c, &s, 600, SP_SENSOR_OK, 48.9f, 0) == REPORT_PERIODIC);
    CHECK(report_decide(&c, &s, 1799, SP_SENSOR_OK, 50.2f, 0) == REPORT_NONE);
    CHECK(report_decide(&c, &s, 1800, SP_SENSOR_OK, 50.2f, 0) == REPORT_PERIODIC);
    /* Falha de sensor ignora a banda morta. */
    report_mark_sent(&s, 2000, SP_SENSOR_TIMEOUT, 0);
    CHECK(report_decide(&c, &s, 2600, SP_SENSOR_TIMEOUT, 0, 0) == REPORT_PERIODIC);
}

/* ------------------------------ telemetria ------------------------------- */

static telemetry_t base_telem(void)
{
    telemetry_t t;
    memset(&t, 0, sizeof(t));
    strcpy(t.device_id, "esp32c3_a0b1c2d3e4f5");
    t.timestamp = 1734315600;
    t.distance_mm = 420.04f;
    t.level_pct = 68.54f;
    t.rssi = -64;
    t.sensor_status = SP_SENSOR_OK;
    strcpy(t.fw_version, "0.1.0");
    t.event = TELEM_EVT_PERIODIC;
    t.seq = 7;
    t.boot_count = 2;
    strcpy(t.reset_reason, "POWERON");
    t.uptime_s = 3600;
    t.free_heap = 150000;
    t.min_free_heap = 120000;
    t.valid_samples = 15;
    t.stddev_mm = 2.44f;
    return t;
}

static void test_telemetry_json_ok(void)
{
    telemetry_t t = base_telem();
    char buf[512];
    int n = telemetry_to_json(&t, buf, sizeof buf);
    CHECK(n > 0);
    const char *expected =
        "{\"device_id\":\"esp32c3_a0b1c2d3e4f5\",\"timestamp\":1734315600,"
        "\"distance_mm\":420.0,\"level_pct\":68.5,\"rssi\":-64,\"sensor_status\":\"OK\","
        "\"fw_version\":\"0.1.0\",\"event\":\"periodic\",\"seq\":7,\"boot_count\":2,"
        "\"reset_reason\":\"POWERON\",\"uptime_s\":3600,\"free_heap\":150000,"
        "\"min_free_heap\":120000,\"valid_samples\":15,\"stddev_mm\":2.4}";
    CHECK(strcmp(buf, expected) == 0);
    if (strcmp(buf, expected) != 0) {
        printf("  obtido:   %s\n  esperado: %s\n", buf, expected);
    }
}

static void test_telemetry_json_failure_is_null(void)
{
    telemetry_t t = base_telem();
    t.sensor_status = SP_SENSOR_TIMEOUT;
    t.distance_mm = 0.0f;
    t.level_pct = 0.0f;
    t.timestamp = 0;
    char buf[512];
    CHECK(telemetry_to_json(&t, buf, sizeof buf) > 0);
    CHECK(strstr(buf, "\"distance_mm\":null") != NULL);
    CHECK(strstr(buf, "\"level_pct\":null") != NULL);
    CHECK(strstr(buf, "\"stddev_mm\":null") != NULL);
    CHECK(strstr(buf, "\"timestamp\":null") != NULL);
    CHECK(strstr(buf, "\"sensor_status\":\"SENSOR_TIMEOUT\"") != NULL);
}

static void test_telemetry_json_critical_and_overflow(void)
{
    telemetry_t t = base_telem();
    t.event = TELEM_EVT_CRITICAL;
    t.critical_flags = SP_EVT_LOW_LEVEL | SP_EVT_RAPID_DROP;
    char buf[512];
    CHECK(telemetry_to_json(&t, buf, sizeof buf) > 0);
    CHECK(strstr(buf, "\"critical_reasons\":[\"LOW_LEVEL\",\"RAPID_DROP\"]") != NULL);
    char small[40];
    CHECK(telemetry_to_json(&t, small, sizeof small) == -1);
}

static void test_telemetry_json_chip_temp(void)
{
    telemetry_t t = base_telem();
    char buf[512];
    CHECK(telemetry_to_json(&t, buf, sizeof buf) > 0);
    CHECK(strstr(buf, "chip_temp_c") == NULL); /* sem leitura: campo ausente */
    t.chip_temp_valid = true;
    t.chip_temp_c = 41.26f;
    CHECK(telemetry_to_json(&t, buf, sizeof buf) > 0);
    CHECK(strstr(buf, ",\"chip_temp_c\":41.3}") != NULL);
    t.chip_temp_c = 300.0f; /* fora da faixa do sensor: omitido */
    CHECK(telemetry_to_json(&t, buf, sizeof buf) > 0);
    CHECK(strstr(buf, "chip_temp_c") == NULL);
}

/* ------------------------------ recuperação ----------------------------- */

static void test_recovery_due(void)
{
    const recovery_cfg_t c = {.first_after_s = 1800, .retry_after_s = 3000};
    recovery_input_t in = {.came_from_recovery = false, .wifi_down_s = 1799, .busy = false};
    CHECK(!recovery_due(&c, &in));
    in.wifi_down_s = 1800;
    CHECK(recovery_due(&c, &in));
    in.busy = true; /* OTA gravando: espera */
    CHECK(!recovery_due(&c, &in));
    in.busy = false;
    in.came_from_recovery = true; /* acabou de sair de uma janela: espera mais */
    CHECK(!recovery_due(&c, &in));
    in.wifi_down_s = 3000;
    CHECK(recovery_due(&c, &in));
    in.wifi_down_s = 0; /* conectado */
    CHECK(!recovery_due(&c, &in));
    const recovery_cfg_t off = {0, 0};
    in.wifi_down_s = 100000;
    CHECK(!recovery_due(&off, &in));
}

/* ------------------------------- semver --------------------------------- */

static int cmp(const char *a, const char *b)
{
    int r = 99;
    if (semver_compare(a, b, &r) != 0) {
        return 99;
    }
    return r;
}

static void test_semver(void)
{
    CHECK(cmp("0.1.0", "0.1.0") == 0);
    CHECK(cmp("0.1.1", "0.1.0") == 1);
    CHECK(cmp("0.2.0", "0.10.0") == -1);
    CHECK(cmp("1.0.0", "0.99.99") == 1);
    CHECK(cmp("1.0.0-beta", "1.0.0") == -1);
    CHECK(cmp("1.0.0-beta.2", "1.0.0-beta.1") == 1);
    CHECK(cmp("1.0.0-beta.9", "1.0.0-beta.10") == -1);
    CHECK(cmp("1.0.0-beta.10", "1.0.0-beta.10") == 0);
    CHECK(cmp("1.0.0-alpha", "1.0.0-alpha.1") == -1);
    CHECK(cmp("1.0.0-alpha.1", "1.0.0-alpha.beta") == -1);
    CHECK(cmp("1.0.0-rc.1", "1.0.0-beta.11") == 1);
    CHECK(cmp("v1.2.3", "1.2.3+build.5") == 0);
    CHECK(cmp("1.2", "1.2.0") == 99);
    CHECK(cmp("1.2.x", "1.2.0") == 99);
    CHECK(cmp("1.2.3-", "1.2.3") == 99);
}

/* ---------------------------- config remota ----------------------------- */

static const char *CFG_JSON =
    "{\"config_version\":3,\"calibration\":{\"d_empty_mm\":1000,\"d_full_mm\":200},"
    "\"geometry\":{\"type\":\"frustum\",\"a_mm\":950,\"b_mm\":1230,\"nominal_liters\":1000},"
    "\"report_interval_s\":600,\"measure_interval_s\":60,\"report_deadband_pct\":1,"
    "\"heartbeat_interval_s\":1800,\"low_level_threshold_pct\":20,\"hysteresis_pct\":5,"
    "\"rapid_drop_threshold_pct\":0,\"rapid_drop_window_s\":1800,"
    "\"abnormal_drop\":{\"enabled\":true,\"threshold_pct\":6,\"night_window_start\":\"01:00\","
    "\"night_window_end\":\"05:00\"},\"timezone\":\"America/Sao_Paulo\",\"ota_channel\":\"beta\"}";

static void test_config_parse_full_example(void)
{
    dev_config_t base, out;
    dev_config_default(&base);
    memset(&out, 0, sizeof out);
    CHECK(dev_config_from_json(CFG_JSON, strlen(CFG_JSON), &base, &out) == DEV_CFG_OK);
    CHECK(out.config_version == 3);
    CHECK(out.cal.d_empty_mm == 1000 && out.cal.d_full_mm == 200);
    CHECK(out.geom.type == SP_GEOM_FRUSTUM && out.geom.a_mm == 950 && out.geom.b_mm == 1230);
    CHECK_NEAR(out.report_deadband_pct, 1.0, 1e-6);
    CHECK(out.ota_beta);
}

static void test_config_defaults_are_valid(void)
{
    dev_config_t c;
    dev_config_default(&c);
    CHECK(dev_config_validate(&c) == DEV_CFG_OK);
}

static void check_rejected(const char *json, dev_config_err_t expected)
{
    dev_config_t base, out;
    dev_config_default(&base);
    out = base;
    out.config_version = 777;
    dev_config_err_t e = dev_config_from_json(json, strlen(json), &base, &out);
    CHECK(e == expected);
    if (e != expected) {
        printf("  json=%s -> %s\n", json, dev_config_err_str(e));
    }
    CHECK(out.config_version == 777); /* saída intocada */
}

static void test_config_rejections(void)
{
    check_rejected("{", DEV_CFG_ERR_JSON);
    check_rejected("[]", DEV_CFG_ERR_JSON);
    check_rejected("{\"config_version\":1}", DEV_CFG_ERR_MISSING);
    /* calibração invertida */
    check_rejected("{\"config_version\":1,\"calibration\":{\"d_empty_mm\":200,\"d_full_mm\":1000},"
                   "\"report_interval_s\":600,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":20,\"hysteresis_pct\":5}",
                   DEV_CFG_ERR_CALIBRATION);
    /* intervalo de envio fora de 5-15 min */
    check_rejected("{\"config_version\":1,\"calibration\":{\"d_empty_mm\":1000,\"d_full_mm\":200},"
                   "\"report_interval_s\":60,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":20,\"hysteresis_pct\":5}",
                   DEV_CFG_ERR_RANGE);
    /* tipo errado */
    check_rejected("{\"config_version\":\"1\",\"calibration\":{\"d_empty_mm\":1000,\"d_full_mm\":200},"
                   "\"report_interval_s\":600,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":20,\"hysteresis_pct\":5}",
                   DEV_CFG_ERR_RANGE);
    /* altura útil de 1 mm */
    check_rejected("{\"config_version\":1,\"calibration\":{\"d_empty_mm\":201,\"d_full_mm\":200},"
                   "\"report_interval_s\":600,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":20,\"hysteresis_pct\":5}",
                   DEV_CFG_ERR_CALIBRATION);
    /* limite + histerese acima de 95 %: o alerta quase nunca rearmaria */
    check_rejected("{\"config_version\":1,\"calibration\":{\"d_empty_mm\":1000,\"d_full_mm\":200},"
                   "\"report_interval_s\":600,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":80,\"hysteresis_pct\":16}",
                   DEV_CFG_ERR_RANGE);
    /* geometria desconhecida */
    check_rejected("{\"config_version\":1,\"calibration\":{\"d_empty_mm\":1000,\"d_full_mm\":200},"
                   "\"report_interval_s\":600,\"measure_interval_s\":60,"
                   "\"low_level_threshold_pct\":20,\"hysteresis_pct\":5,"
                   "\"geometry\":{\"type\":\"sphere\",\"a_mm\":10}}",
                   DEV_CFG_ERR_GEOMETRY);
}

static void test_config_geometry_null_clears(void)
{
    dev_config_t base, out;
    dev_config_default(&base);
    base.geom.type = SP_GEOM_CYLINDER;
    base.geom.a_mm = 1000;
    const char *j = "{\"config_version\":2,\"calibration\":{\"d_empty_mm\":1500,\"d_full_mm\":300},"
                    "\"report_interval_s\":900,\"measure_interval_s\":30,"
                    "\"low_level_threshold_pct\":15,\"hysteresis_pct\":5,\"geometry\":null}";
    CHECK(dev_config_from_json(j, strlen(j), &base, &out) == DEV_CFG_OK);
    CHECK(out.geom.type == SP_GEOM_NONE);
    /* Opcionais ausentes mantêm o valor anterior. */
    CHECK(out.heartbeat_interval_s == base.heartbeat_interval_s);
}

int main(void)
{
    RUN_TEST(test_backoff_doubles_and_caps);
    RUN_TEST(test_backoff_jitter_bounds);
    RUN_TEST(test_button_actions_by_duration);
    RUN_TEST(test_button_debounce);
    RUN_TEST(test_button_held_at_boot_is_ignored);
    RUN_TEST(test_report_first_and_periodic);
    RUN_TEST(test_report_critical_is_immediate);
    RUN_TEST(test_report_status_change_with_gap);
    RUN_TEST(test_report_deadband_and_heartbeat);
    RUN_TEST(test_telemetry_json_ok);
    RUN_TEST(test_telemetry_json_failure_is_null);
    RUN_TEST(test_telemetry_json_critical_and_overflow);
    RUN_TEST(test_telemetry_json_chip_temp);
    RUN_TEST(test_recovery_due);
    RUN_TEST(test_semver);
    RUN_TEST(test_config_parse_full_example);
    RUN_TEST(test_config_defaults_are_valid);
    RUN_TEST(test_config_rejections);
    RUN_TEST(test_config_geometry_null_clears);
    TEST_REPORT();
}
