/*
 * Monitor de Nível V0 — ponto de entrada.
 *
 * Modos de boot:
 *  - BANCADA (Kconfig): só sensor e console.
 *  - PROVISIONAMENTO: BLE ativo para onboarding. Entra quando não há Wi-Fi
 *    ou vínculo com a nuvem, ou quando o usuário segura o botão por 3 s
 *    (a flag é gravada e o aparelho reinicia). Ao terminar, reinicia em
 *    modo normal — assim a pilha BLE nunca ocupa RAM na operação normal.
 *  - NORMAL: medição, MQTT/TLS, config remota, OTA.
 */
#include <string.h>

#include "app.h"
#include "bench.h"
#include "board.h"
#include "button.h"
#include "esp_app_desc.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_system.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "led.h"
#include "measure.h"
#include "net.h"
#include "provisioning.h"
#include "storage.h"

static const char *TAG = "main";

static QueueHandle_t s_button_q;

static void button_cb(button_event_t evt, void *ctx)
{
    (void)ctx;
    button_msg_t m = {.evt = evt};
    xQueueSend(s_button_q, &m, 0);
}

/* ------------------------- modo provisionamento ------------------------- */

static void live_cb(prov_live_t *out, void *ctx)
{
    (void)ctx;
    measurement_t m;
    if (!measure_last(&m)) {
        out->valid = false;
        return;
    }
    out->valid = true;
    out->status = m.burst.status;
    out->distance_mm = m.filtered_mm;
    out->stddev_mm = m.burst.stddev_mm;
    out->age_ms = (uint32_t)((esp_timer_get_time() - m.t_us) / 1000);
}

static esp_err_t calib_cb(uint16_t d_empty, uint16_t d_full, void *ctx)
{
    (void)ctx;
    dev_config_t cfg;
    storage_load_config(&cfg);
    cfg.cal.d_empty_mm = d_empty;
    cfg.cal.d_full_mm = d_full;
    if (dev_config_validate(&cfg) != DEV_CFG_OK) {
        return ESP_ERR_INVALID_ARG;
    }
    measure_apply_config(&cfg);
    return storage_save_config(&cfg);
}

/* Medição contínua durante o pareamento (leitura ao vivo no app). */
static void prov_measure_task(void *arg)
{
    (void)arg;
    for (;;) {
        measure_run(NULL);
        vTaskDelay(pdMS_TO_TICKS(1000));
    }
}

/* No pareamento o botão só atende "desligar" e "reset de fábrica". */
static void prov_button_task(void *arg)
{
    (void)arg;
    button_msg_t m;
    for (;;) {
        if (xQueueReceive(s_button_q, &m, portMAX_DELAY) != pdTRUE) {
            continue;
        }
        if (m.evt == BTN_EVT_HOLD_SLEEP) {
            led_set(LED_OFF);
        } else if (m.evt == BTN_EVT_HOLD_RESET) {
            led_set(LED_ON);
        } else if (m.evt == BTN_EVT_ACTION_SLEEP) {
            storage_set_boot_mode(BOOT_MODE_NORMAL);
            app_enter_deep_sleep();
        } else if (m.evt == BTN_EVT_ACTION_FACTORY_RESET) {
            storage_factory_reset();
            net_forget_wifi();
            storage_set_boot_mode(BOOT_MODE_PROVISIONING);
            esp_restart();
        } else if (m.evt == BTN_EVT_SHORT_PRESS || m.evt == BTN_EVT_ACTION_PAIRING) {
            led_set(LED_PAIRING);
        }
    }
}

static void run_provisioning(const char *device_id, bool already_configured)
{
    /* Uma imagem nova que chegou até o pareamento é considerada saudável:
     * se não marcar, o bootloader faria rollback no próximo reboot. */
    if (esp_ota_get_running_partition()) {
        esp_ota_mark_app_valid_cancel_rollback();
    }

    led_set(LED_PAIRING);
    xTaskCreate(prov_measure_task, "prov_meas", 4096, NULL, 3, NULL);
    xTaskCreate(prov_button_task, "prov_btn", 3072, NULL, 5, NULL);

    const prov_config_t pc = {
        .device_id = device_id,
        .fw_version = esp_app_get_description()->version,
        .default_api_base = CONFIG_NIVEL_API_BASE_URL,
        .get_live = live_cb,
        .on_calibration = calib_cb,
        .timeout_s = already_configured ? CONFIG_NIVEL_PAIRING_TIMEOUT_S : 0,
    };
    esp_err_t err = prov_run(&pc);
    ESP_LOGI(TAG, "pareamento terminou: %s", err == ESP_OK ? "concluido" : "prazo expirou");
    storage_set_boot_mode(BOOT_MODE_NORMAL);
    esp_restart();
}

/* --------------------------------- boot --------------------------------- */

static void seed_dev_credentials(void)
{
    /* Credenciais de desenvolvimento (menuconfig) para testar com um broker
     * local antes do backend do Marco 4 existir. */
    if (strlen(CONFIG_NIVEL_DEV_MQTT_URI) == 0 || storage_has_creds()) {
        return;
    }
    cloud_creds_t c = {0};
    strlcpy(c.mqtt_uri, CONFIG_NIVEL_DEV_MQTT_URI, sizeof(c.mqtt_uri));
    strlcpy(c.device_secret, CONFIG_NIVEL_DEV_DEVICE_SECRET, sizeof(c.device_secret));
    strlcpy(c.api_base, CONFIG_NIVEL_API_BASE_URL, sizeof(c.api_base));
    if (storage_save_creds(&c) == ESP_OK) {
        ESP_LOGW(TAG, "usando credenciais de DESENVOLVIMENTO (%s)", c.mqtt_uri);
    }
}

void app_main(void)
{
    ESP_ERROR_CHECK(storage_init());
    uint32_t boot_count = storage_boot_count_increment();

    ESP_ERROR_CHECK(led_init(BOARD_GPIO_LED));
    led_set(LED_BOOT);

    s_button_q = xQueueCreate(8, sizeof(button_msg_t));
    ESP_ERROR_CHECK(button_init(BOARD_GPIO_BUTTON, button_cb, NULL));
    ESP_ERROR_CHECK(measure_init());

#if CONFIG_NIVEL_BENCH_MODE
    esp_ota_mark_app_valid_cancel_rollback();
    bench_run();
#endif

    seed_dev_credentials();

    boot_mode_t mode = storage_get_boot_mode();
    /* Inicializa o Wi-Fi antes de decidir: as credenciais ficam na NVS do esp_wifi. */
    ESP_ERROR_CHECK(net_init(mode == BOOT_MODE_NORMAL));
    bool configured = net_has_wifi_credentials() && storage_has_creds();

    char device_id[24];
    net_device_id(device_id, sizeof(device_id));
    ESP_LOGI(TAG, "%s modo=%s configurado=%d", device_id,
             mode == BOOT_MODE_PROVISIONING ? "pareamento" : "normal", configured);

    if (mode == BOOT_MODE_PROVISIONING || !configured) {
        if (mode == BOOT_MODE_NORMAL) {
            /* Reinicia com o Wi-Fi sem reconexão automática. */
            storage_set_boot_mode(BOOT_MODE_PROVISIONING);
            esp_restart();
        }
        run_provisioning(device_id, configured);
    }

    app_run(s_button_q, boot_count);
}
