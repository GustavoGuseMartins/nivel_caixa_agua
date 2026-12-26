#include "measure.h"

#include <stdio.h>
#include <string.h>

#include "board.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/semphr.h"
#include "sp_event.h"
#include "sp_level.h"
#include "sp_temporal.h"

static const char *TAG = "measure";

/* Intervalos de medição sem leitura aceita até o filtro recomeçar do zero. */
#define FILTER_MAX_GAP_CYCLES 3

static a02yyuw_handle_t s_sensor;
static SemaphoreHandle_t s_lock;     /* protege config, filtros e última medição */
static SemaphoreHandle_t s_run_lock; /* serializa o uso do sensor */
static sp_burst_config_t s_burst_cfg;
static sp_kalman1d_t s_kf;
static sp_event_config_t s_event_cfg;
static sp_event_state_t s_event_state;
static sp_calibration_t s_cal;
static sp_geometry_t s_geom;
static measurement_t s_last;
static bool s_has_last;
static int64_t s_last_filter_us;

esp_err_t measure_init(void)
{
    s_lock = xSemaphoreCreateMutex();
    s_run_lock = xSemaphoreCreateMutex();
    if (!s_lock || !s_run_lock) {
        return ESP_ERR_NO_MEM;
    }
    a02yyuw_config_t scfg = A02YYUW_DEFAULT_CONFIG();
    scfg.rx_gpio = BOARD_GPIO_SENSOR_RX;
    scfg.tx_gpio = BOARD_GPIO_SENSOR_TX;
    esp_err_t err = a02yyuw_init(&scfg, &s_sensor);
    if (err != ESP_OK) {
        return err;
    }
    sp_burst_config_default(&s_burst_cfg);
    /* q = 0,5 mm²/s; reinício por salto: 2 leituras concordantes a mais de
     * 60 mm. O intervalo máximo vem da config (measure_apply_config). */
    sp_kalman1d_init(&s_kf, 0.5f, 4.0f, 60.0f, 2, 0.0f);
    sp_event_config_default(&s_event_cfg);
    sp_event_init(&s_event_state);

    dev_config_t def;
    dev_config_default(&def);
    measure_apply_config(&def);
    return ESP_OK;
}

void measure_apply_config(const dev_config_t *cfg)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    s_cal = cfg->cal;
    s_geom = cfg->geom;
    s_kf.max_gap_s = (float)(cfg->measure_interval_s * FILTER_MAX_GAP_CYCLES);
    s_event_cfg.low_threshold_pct = cfg->low_level_threshold_pct;
    s_event_cfg.hysteresis_pct = cfg->hysteresis_pct;
    s_event_cfg.drop_threshold_pct = cfg->rapid_drop_threshold_pct;
    s_event_cfg.drop_window_s = cfg->rapid_drop_window_s;
    xSemaphoreGive(s_lock);
}

#if CONFIG_NIVEL_BENCH_MODE
/* Valores brutos da rajada, na ordem de chegada (roteiro de bancada do README). */
static void log_raw_samples(const uint16_t *samples, size_t n)
{
    char line[SP_BURST_MAX_SAMPLES * 6 + 1]; /* até 5 dígitos + espaço */
    size_t pos = 0;
    line[0] = '\0';
    for (size_t i = 0; i < n && pos < sizeof(line); i++) {
        pos += (size_t)snprintf(line + pos, sizeof(line) - pos, " %u", samples[i]);
    }
    ESP_LOGI(TAG, "bruto (mm):%s", n > 0 ? line : " nenhum frame valido");
}
#endif

void measure_run(measurement_t *out)
{
    measurement_t m;
    memset(&m, 0, sizeof(m));
    uint16_t samples[SP_BURST_MAX_SAMPLES];

    xSemaphoreTake(s_run_lock, portMAX_DELAY);
    a02yyuw_read_burst(s_sensor, samples, CONFIG_NIVEL_BURST_SAMPLES, &m.link);
    xSemaphoreGive(s_run_lock);

    m.t_us = esp_timer_get_time();

    xSemaphoreTake(s_lock, portMAX_DELAY);
    m.burst = sp_burst_process(&s_burst_cfg, samples, m.link.frames_ok, m.link.checksum_errors);
    m.status = m.burst.status;
    /* Eco além do fundo não entra no filtro: contaminaria as próximas leituras. */
    float burst_pct;
    if (m.status == SP_SENSOR_OK && sp_level_pct(&s_cal, m.burst.distance_mm, &burst_pct) != SP_OK) {
        m.status = SP_SENSOR_OUT_OF_RANGE;
        m.filtered_mm = m.burst.distance_mm; /* o pareamento ainda mostra a distância */
    }
    if (m.status == SP_SENSOR_OK) {
        float dt = s_last_filter_us ? (float)(m.t_us - s_last_filter_us) / 1e6f : 0.0f;
        float r = m.burst.used ? (m.burst.stddev_mm * m.burst.stddev_mm) / (float)m.burst.used : 0.0f;
        m.filtered_mm = sp_kalman1d_update(&s_kf, m.burst.distance_mm, r, dt);
        s_last_filter_us = m.t_us;

        m.level_valid = sp_level_pct(&s_cal, m.filtered_mm, &m.level_pct) == SP_OK;
        if (s_geom.type != SP_GEOM_NONE) {
            m.volume_valid = sp_volume_liters(&s_cal, &s_geom, m.filtered_mm, &m.volume_l) == SP_OK;
        }
        if (m.level_valid) {
            m.events = sp_event_update(&s_event_state, &s_event_cfg, (uint32_t)(m.t_us / 1000000),
                                       m.level_pct);
        } else {
            /* Estimativa antiga fora de uma calibração recém-alterada. */
            m.status = SP_SENSOR_OUT_OF_RANGE;
        }
    }
    s_last = m;
    s_has_last = true;
    xSemaphoreGive(s_lock);

#if CONFIG_NIVEL_BENCH_MODE
    log_raw_samples(samples, m.link.frames_ok);
#endif
    if (m.status == SP_SENSOR_OK) {
        ESP_LOGI(TAG, "dist=%.1f filt=%.1f mm sd=%.1f used=%u/%u nivel=%.1f%% ev=0x%lx",
                 (double)m.burst.distance_mm, (double)m.filtered_mm, (double)m.burst.stddev_mm,
                 m.burst.used, m.link.frames_ok, (double)m.level_pct, (unsigned long)m.events);
    } else {
        ESP_LOGW(TAG, "sensor_status=%s%s mediana=%.1f mm frames=%u ck_err=%u bytes=%lu",
                 sp_sensor_status_str(m.status), m.burst.no_consensus ? " (ecos divididos)" : "",
                 (double)m.burst.median_mm, m.link.frames_ok, m.link.checksum_errors,
                 (unsigned long)m.link.bytes_received);
    }
    if (out) {
        *out = m;
    }
}

bool measure_last(measurement_t *out)
{
    xSemaphoreTake(s_lock, portMAX_DELAY);
    bool has = s_has_last;
    if (has) {
        *out = s_last;
    }
    xSemaphoreGive(s_lock);
    return has;
}
