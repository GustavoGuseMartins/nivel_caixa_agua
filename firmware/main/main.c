/*
 * Monitor de Nível V0 — aplicação de BANCADA (Marco 2).
 *
 * Lê rajadas do A02YYUW, aplica o pipeline de sinal e imprime o resultado no
 * console USB. Serve para a validação de precisão em 5 pontos (0/25/50/75/100 %)
 * e para observar o comportamento com água agitada.
 *
 * Conectividade, BLE, botão/LED, NVS e OTA entram no Marco 3; os valores de
 * calibração aqui vêm do menuconfig ("Monitor de Nível").
 */
#include <inttypes.h>
#include <stdio.h>

#include "a02yyuw.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "sp_burst.h"
#include "sp_event.h"
#include "sp_level.h"
#include "sp_temporal.h"

static const char *TAG = "bench";

void app_main(void)
{
    ESP_LOGI(TAG, "Monitor de Nivel fw %s (modo bancada)", esp_app_get_description()->version);

    /* Na bancada, uma imagem que chegou aqui é considerada saudável. No
     * Marco 3 isso passa a depender da primeira conexão com a nuvem. */
    esp_ota_mark_app_valid_cancel_rollback();

    a02yyuw_config_t scfg = A02YYUW_DEFAULT_CONFIG();
    a02yyuw_handle_t sensor;
    ESP_ERROR_CHECK(a02yyuw_init(&scfg, &sensor));

    sp_burst_config_t bcfg;
    sp_burst_config_default(&bcfg);

    sp_kalman1d_t kf;
    sp_kalman1d_init(&kf, 0.5f, 4.0f, 60.0f, 2);

    const sp_calibration_t cal = {
        .d_empty_mm = CONFIG_NIVEL_D_EMPTY_MM,
        .d_full_mm = CONFIG_NIVEL_D_FULL_MM,
    };
    if (sp_calibration_validate(&cal) != SP_OK) {
        ESP_LOGE(TAG, "calibracao invalida: vazio=%u cheio=%u", cal.d_empty_mm, cal.d_full_mm);
    }

    sp_event_config_t ecfg;
    sp_event_config_default(&ecfg);
    sp_event_state_t est;
    sp_event_init(&est);

    uint16_t samples[SP_BURST_MAX_SAMPLES];
    const size_t n = CONFIG_NIVEL_BURST_SAMPLES;
    int64_t last_us = 0;

    for (;;) {
        a02yyuw_burst_stats_t st;
        a02yyuw_read_burst(sensor, samples, n, &st);
        sp_burst_result_t r = sp_burst_process(&bcfg, samples, st.frames_ok, st.checksum_errors);

        int64_t now_us = esp_timer_get_time();
        float dt_s = last_us ? (float)(now_us - last_us) / 1e6f : 0.0f;

        if (r.status == SP_SENSOR_OK) {
            float var = r.used ? (r.stddev_mm * r.stddev_mm) / (float)r.used : 0.0f;
            float filtered = sp_kalman1d_update(&kf, r.distance_mm, var, dt_s);
            last_us = now_us;

            float pct = -1.0f;
            sp_level_pct(&cal, filtered, &pct);
            uint32_t ev = sp_event_update(&est, &ecfg, (uint32_t)(now_us / 1000000), pct);

            ESP_LOGI(TAG, "raw=%.1fmm med=%.1fmm sd=%.1fmm used=%u/%u filt=%.1fmm nivel=%.1f%% ck_err=%u%s",
                     r.distance_mm, r.median_mm, r.stddev_mm, r.used, st.frames_ok, filtered, pct,
                     st.checksum_errors, ev ? " EVENTO" : "");
        } else {
            /* Nunca reportar 0 % por falha de leitura. */
            ESP_LOGW(TAG, "sensor_status=%s frames=%u ck_err=%u bytes=%" PRIu32,
                     sp_sensor_status_str(r.status), st.frames_ok, st.checksum_errors,
                     st.bytes_received);
        }

        vTaskDelay(pdMS_TO_TICKS(CONFIG_NIVEL_MEASURE_INTERVAL_S * 1000));
    }
}
