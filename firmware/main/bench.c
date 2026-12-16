/*
 * Modo BANCADA (CONFIG_NIVEL_BENCH_MODE): só sensor + pipeline + console,
 * sem Wi-Fi/BLE. Para a validação de precisão em 5 pontos e testes com água
 * agitada antes de existir backend.
 */
#include "bench.h"

#include "dev_config.h"
#include "esp_log.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "led.h"
#include "measure.h"
#include "storage.h"

#if CONFIG_NIVEL_BENCH_MODE
static const char *TAG = "bench";

void bench_run(void)
{
    ESP_LOGW(TAG, "MODO BANCADA: sem Wi-Fi/BLE; intervalo %d s", CONFIG_NIVEL_BENCH_INTERVAL_S);
    dev_config_t cfg;
    storage_load_config(&cfg);
    measure_apply_config(&cfg);
    ESP_LOGI(TAG, "calibracao: vazio=%u mm cheio=%u mm", cfg.cal.d_empty_mm, cfg.cal.d_full_mm);

    for (;;) {
        measurement_t m;
        measure_run(&m);
        led_set(m.burst.status == SP_SENSOR_OK ? LED_NORMAL : LED_ERROR);
        vTaskDelay(pdMS_TO_TICKS(CONFIG_NIVEL_BENCH_INTERVAL_S * 1000));
    }
}
#endif /* CONFIG_NIVEL_BENCH_MODE */
