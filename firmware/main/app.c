/*
 * Máquina de estados da operação normal.
 *
 * Uma única task (a main) concentra as decisões; as outras (botão, MQTT,
 * OTA) só postam eventos numa fila. Assim não há disputa por estado e o
 * Task WDT vigia um laço só.
 *
 * Ciclo: medir (rajada sem transmitir ao mesmo tempo) -> decidir envio ->
 * publicar ou guardar no buffer offline.
 */
#include "app.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include "board.h"
#include "button.h"
#include "cJSON.h"
#include "chip_temp.h"
#include "cloud.h"
#include "coredump_upload.h"
#include "esp_app_desc.h"
#include "esp_heap_caps.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_sleep.h"
#include "esp_system.h"
#include "esp_task_wdt.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "led.h"
#include "measure.h"
#include "net.h"
#include "ota.h"
#include "recovery.h"
#include "report_sched.h"
#include "sp_event.h"
#include "storage.h"
#include "telemetry.h"

static const char *TAG = "app";

#define OFFLINE_BUFFER_LEN   48
#define LOOP_MAX_WAIT_MS     1000
#define ERROR_WIFI_AFTER_S   60
#define ERROR_CLOUD_AFTER_S  120
#define REPORT_MIN_GAP_S     60

typedef enum {
    EV_BUTTON,
    EV_CONFIG,
    EV_CMD,
    EV_CLOUD_CONNECTED,
    EV_OTA_DONE,
    EV_COREDUMP_DONE,
} ev_type_t;

typedef struct {
    ev_type_t type;
    int       arg;
    char     *data; /* malloc; liberado pelo consumidor */
    int       len;
} app_event_t;

typedef struct {
    QueueHandle_t  q;
    dev_config_t   cfg;
    cloud_creds_t  creds;
    char           device_id[24];
    char           fw_version[32];
    char           reset_reason[16];
    uint32_t       boot_count;
    uint32_t       seq;
    report_state_t report;
    bool           measure_now;
    bool           force_report;   /* comando measure_now: envia mesmo sem motivo */
    uint8_t        hold_stage;     /* feedback do botão: 0, 1 pairing, 2 sleep, 3 reset */
    bool           ota_running;
    char           ota_cmd_id[40]; /* comando que pediu o OTA, para o ack */
    bool           coredump_pending; /* crash anterior ainda não enviado */
    bool           coredump_running;
    int64_t        cloud_down_since_us;
    sp_sensor_status_t last_status;
    led_pattern_t  led_current;

    telemetry_t    buf[OFFLINE_BUFFER_LEN];
    uint8_t        buf_head;
    uint8_t        buf_count;
} app_t;

static app_t s_app;

/* ------------------------------ utilitários ----------------------------- */

static uint32_t uptime_s(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000000);
}

static const char *reset_reason_str(esp_reset_reason_t r)
{
    switch (r) {
    case ESP_RST_POWERON:   return "POWERON";
    case ESP_RST_EXT:       return "EXT";
    case ESP_RST_SW:        return "SW";
    case ESP_RST_PANIC:     return "PANIC";
    case ESP_RST_INT_WDT:   return "INT_WDT";
    case ESP_RST_TASK_WDT:  return "TASK_WDT";
    case ESP_RST_WDT:       return "WDT";
    case ESP_RST_DEEPSLEEP: return "DEEPSLEEP";
    case ESP_RST_BROWNOUT:  return "BROWNOUT";
    case ESP_RST_USB:       return "USB";
    case ESP_RST_JTAG:      return "JTAG";
    default:                return "UNKNOWN";
    }
}

static void post(ev_type_t type, int arg, const char *data, int len)
{
    app_event_t ev = {.type = type, .arg = arg, .data = NULL, .len = 0};
    if (data && len > 0) {
        ev.data = malloc((size_t)len + 1);
        if (!ev.data) {
            return;
        }
        memcpy(ev.data, data, (size_t)len);
        ev.data[len] = '\0';
        ev.len = len;
    }
    if (xQueueSend(s_app.q, &ev, 0) != pdTRUE) {
        free(ev.data);
        ESP_LOGW(TAG, "fila cheia, evento %d descartado", type);
    }
}

/* --------------------------- callbacks externos ------------------------- */

static void on_cloud_connected(void *ctx) { (void)ctx; post(EV_CLOUD_CONNECTED, 0, NULL, 0); }
static void on_cloud_config(const char *d, int l, void *ctx) { (void)ctx; post(EV_CONFIG, 0, d, l); }
static void on_cloud_cmd(const char *d, int l, void *ctx) { (void)ctx; post(EV_CMD, 0, d, l); }

/* ---------------------------- buffer offline ---------------------------- */

static void buffer_push(const telemetry_t *t)
{
    uint8_t idx = (uint8_t)((s_app.buf_head + s_app.buf_count) % OFFLINE_BUFFER_LEN);
    if (s_app.buf_count == OFFLINE_BUFFER_LEN) {
        s_app.buf_head = (uint8_t)((s_app.buf_head + 1) % OFFLINE_BUFFER_LEN); /* descarta a mais antiga */
        idx = (uint8_t)((s_app.buf_head + s_app.buf_count - 1) % OFFLINE_BUFFER_LEN);
    } else {
        s_app.buf_count++;
    }
    s_app.buf[idx] = *t;
}

static bool publish_telemetry(telemetry_t *t)
{
    /* Leitura feita antes do SNTP: reconstrói o horário pelo uptime. */
    if (t->timestamp <= 0 && net_time_valid()) {
        t->timestamp = (int64_t)time(NULL) - (int64_t)(uptime_s() - t->uptime_s);
    }
    char json[640];
    if (telemetry_to_json(t, json, sizeof(json)) < 0) {
        ESP_LOGE(TAG, "telemetria nao coube no buffer");
        return true; /* descarta: tentar de novo não resolve */
    }
    return cloud_publish("telemetry", json, 1, false) == ESP_OK;
}

static void buffer_flush(void)
{
    while (s_app.buf_count > 0 && cloud_is_connected()) {
        telemetry_t *t = &s_app.buf[s_app.buf_head];
        if (!publish_telemetry(t)) {
            return;
        }
        s_app.buf_head = (uint8_t)((s_app.buf_head + 1) % OFFLINE_BUFFER_LEN);
        s_app.buf_count--;
    }
}

static void send_or_buffer(telemetry_t *t)
{
    if (s_app.buf_count == 0 && cloud_is_connected() && publish_telemetry(t)) {
        return;
    }
    buffer_push(t);
    buffer_flush();
}

/* ------------------------------- medição -------------------------------- */

static void measurement_cycle(void)
{
    measurement_t m;
    measure_run(&m);
    s_app.last_status = m.burst.status;

    uint32_t now = uptime_s();
    report_cfg_t rc = {
        .report_interval_s = s_app.cfg.report_interval_s,
        .heartbeat_s = s_app.cfg.heartbeat_interval_s,
        .min_gap_s = REPORT_MIN_GAP_S,
        .deadband_pct = s_app.cfg.report_deadband_pct,
    };
    report_reason_t reason = report_decide(&rc, &s_app.report, now, m.burst.status, m.level_pct, m.events);
    if (reason == REPORT_NONE && s_app.force_report) {
        reason = REPORT_PERIODIC;
    }
    s_app.force_report = false;
    if (reason == REPORT_NONE) {
        return;
    }

    telemetry_t t;
    memset(&t, 0, sizeof(t));
    strlcpy(t.device_id, s_app.device_id, sizeof(t.device_id));
    t.timestamp = net_time_valid() ? (int64_t)time(NULL) : 0;
    t.distance_mm = m.filtered_mm;
    t.level_pct = m.level_pct;
    t.sensor_status = (m.burst.status == SP_SENSOR_OK && !m.level_valid) ? SP_SENSOR_OUT_OF_RANGE
                                                                          : m.burst.status;
    t.rssi = net_rssi();
    strlcpy(t.fw_version, s_app.fw_version, sizeof(t.fw_version));
    t.event = reason == REPORT_FIRST      ? TELEM_EVT_BOOT
              : reason == REPORT_CRITICAL ? TELEM_EVT_CRITICAL
                                          : TELEM_EVT_PERIODIC;
    t.critical_flags = m.events;
    t.seq = s_app.seq++;
    t.boot_count = s_app.boot_count;
    strlcpy(t.reset_reason, s_app.reset_reason, sizeof(t.reset_reason));
    t.uptime_s = now;
    t.free_heap = (uint32_t)esp_get_free_heap_size();
    t.min_free_heap = (uint32_t)esp_get_minimum_free_heap_size();
    t.valid_samples = m.burst.in_range;
    t.stddev_mm = m.burst.stddev_mm;
    t.chip_temp_valid = chip_temp_read(&t.chip_temp_c);

    ESP_LOGI(TAG, "envio (%s) seq=%" PRIu32 " buffer=%u", telem_event_str(t.event), t.seq, s_app.buf_count);
    send_or_buffer(&t);
    report_mark_sent(&s_app.report, now, m.burst.status, m.level_pct);
}

/* ------------------------------ config / cmd ---------------------------- */

static void publish_config_ack(uint32_t version, dev_config_err_t err)
{
    char ack[128];
    if (err == DEV_CFG_OK) {
        snprintf(ack, sizeof(ack), "{\"config_version\":%" PRIu32 ",\"ok\":true}", version);
    } else {
        snprintf(ack, sizeof(ack), "{\"config_version\":%" PRIu32 ",\"ok\":false,\"error\":\"%s\"}",
                 version, dev_config_err_str(err));
    }
    cloud_publish("config/ack", ack, 1, false);
}

static void handle_config(const char *json, int len)
{
    dev_config_t next;
    dev_config_err_t err = dev_config_from_json(json, (size_t)len, &s_app.cfg, &next);
    if (err != DEV_CFG_OK) {
        uint32_t version = 0;
        cJSON *j = cJSON_ParseWithLength(json, (size_t)len);
        const cJSON *v = cJSON_GetObjectItemCaseSensitive(j, "config_version");
        if (cJSON_IsNumber(v) && v->valuedouble >= 0) {
            version = (uint32_t)v->valuedouble;
        }
        cJSON_Delete(j);
        ESP_LOGE(TAG, "config v%" PRIu32 " rejeitada: %s", version, dev_config_err_str(err));
        publish_config_ack(version, err);
        return;
    }
    if (next.config_version != s_app.cfg.config_version ||
        memcmp(&next, &s_app.cfg, sizeof(next)) != 0) {
        s_app.cfg = next;
        storage_save_config(&s_app.cfg);
        measure_apply_config(&s_app.cfg);
        ESP_LOGI(TAG, "config v%" PRIu32 " aplicada", s_app.cfg.config_version);
    }
    publish_config_ack(next.config_version, DEV_CFG_OK);
}

static void publish_cmd_ack(const char *id, bool ok, const char *error)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "id", id ? id : "");
    cJSON_AddBoolToObject(o, "ok", ok);
    if (error) {
        cJSON_AddStringToObject(o, "error", error);
    }
    char *s = cJSON_PrintUnformatted(o);
    cJSON_Delete(o);
    if (s) {
        cloud_publish("cmd/ack", s, 1, false);
        free(s);
    }
}

static void ota_task(void *arg)
{
    (void)arg;
    ota_params_t p = {
        .api_base = s_app.creds.api_base,
        .device_id = s_app.device_id,
        .device_secret = s_app.creds.device_secret,
        .current_version = s_app.fw_version,
        .beta_channel = s_app.cfg.ota_beta,
    };
    ota_result_t r = ota_check_and_update(&p);
    post(EV_OTA_DONE, (int)r, NULL, 0);
    vTaskDelete(NULL);
}

static void coredump_task(void *arg)
{
    (void)arg;
    esp_err_t err = coredump_upload(s_app.creds.api_base, s_app.device_id, s_app.creds.device_secret,
                                    s_app.fw_version);
    post(EV_COREDUMP_DONE, err == ESP_OK, NULL, 0);
    vTaskDelete(NULL);
}

/* Uma tentativa por boot, já conectado e nunca junto com o OTA (duas sessões
 * TLS além da do MQTT apertam a RAM do C3). Falhou: tenta no próximo boot. */
static void maybe_start_coredump_upload(void)
{
    if (!s_app.coredump_pending || s_app.coredump_running || s_app.ota_running) {
        return;
    }
    s_app.coredump_pending = false;
    s_app.coredump_running = true;
    if (xTaskCreate(coredump_task, "coredump", 8192, NULL, 3, NULL) != pdPASS) {
        s_app.coredump_running = false;
    }
}

static void start_ota(const char *cmd_id)
{
    if (s_app.ota_running || s_app.coredump_running) {
        if (cmd_id) {
            publish_cmd_ack(cmd_id, false, s_app.ota_running ? "OTA_IN_PROGRESS" : "BUSY");
        }
        return;
    }
    strlcpy(s_app.ota_cmd_id, cmd_id ? cmd_id : "", sizeof(s_app.ota_cmd_id));
    s_app.ota_running = true;
    if (xTaskCreate(ota_task, "ota", 8192, NULL, 4, NULL) != pdPASS) {
        s_app.ota_running = false;
        if (cmd_id) {
            publish_cmd_ack(cmd_id, false, "NO_MEMORY");
        }
    }
}

static void handle_cmd(const char *json, int len)
{
    cJSON *j = cJSON_ParseWithLength(json, (size_t)len);
    const cJSON *id = cJSON_GetObjectItemCaseSensitive(j, "id");
    const cJSON *cmd = cJSON_GetObjectItemCaseSensitive(j, "cmd");
    const char *ids = cJSON_IsString(id) ? id->valuestring : "";
    const char *cmds = cJSON_IsString(cmd) ? cmd->valuestring : "";

    if (strcmp(cmds, "reboot") == 0) {
        publish_cmd_ack(ids, true, NULL);
        cJSON_Delete(j);
        vTaskDelay(pdMS_TO_TICKS(500));
        esp_restart();
    } else if (strcmp(cmds, "measure_now") == 0) {
        s_app.measure_now = true;
        s_app.force_report = true;
        publish_cmd_ack(ids, true, NULL);
    } else if (strcmp(cmds, "ota_check") == 0) {
        start_ota(ids); /* ack quando terminar */
    } else {
        publish_cmd_ack(ids, false, "UNKNOWN_CMD");
    }
    cJSON_Delete(j);
}

/* ------------------------------- botão ---------------------------------- */

void app_enter_deep_sleep(void)
{
    ESP_LOGW(TAG, "desligando (Deep Sleep); toque no botao para religar");
    led_set(LED_OFF);
    if (cloud_is_connected()) {
        cloud_publish_shutdown(3000);
    }
    cloud_stop();
    esp_wifi_stop();
    /* O wake é por nível baixo: espera o botão estar solto. */
    for (int i = 0; i < 100 && button_is_pressed(); i++) {
        vTaskDelay(pdMS_TO_TICKS(50));
    }
    vTaskDelay(pdMS_TO_TICKS(100));
    ESP_ERROR_CHECK(button_enable_deep_sleep_wakeup());
    esp_deep_sleep_start();
}

static void handle_button(button_event_t e)
{
    switch (e) {
    case BTN_EVT_PRESSED:      s_app.hold_stage = 0; break;
    case BTN_EVT_HOLD_PAIRING: s_app.hold_stage = 1; break;
    case BTN_EVT_HOLD_SLEEP:   s_app.hold_stage = 2; break;
    case BTN_EVT_HOLD_RESET:   s_app.hold_stage = 3; break;
    case BTN_EVT_SHORT_PRESS:
        s_app.hold_stage = 0;
        s_app.measure_now = true;
        break;
    case BTN_EVT_ACTION_PAIRING:
        ESP_LOGW(TAG, "entrando em pareamento BLE (reinicia)");
        storage_set_boot_mode(BOOT_MODE_PROVISIONING);
        esp_restart();
        break;
    case BTN_EVT_ACTION_SLEEP:
        app_enter_deep_sleep();
        break;
    case BTN_EVT_ACTION_FACTORY_RESET:
        ESP_LOGW(TAG, "RESET DE FABRICA");
        storage_factory_reset();
        net_forget_wifi();
        storage_set_boot_mode(BOOT_MODE_PROVISIONING);
        esp_restart();
        break;
    default:
        break;
    }
}

/* --------------------------------- LED ---------------------------------- */

static void update_led(void)
{
    led_pattern_t want;
    uint32_t cloud_down_s = s_app.cloud_down_since_us
                                ? (uint32_t)((esp_timer_get_time() - s_app.cloud_down_since_us) / 1000000)
                                : 0;
    if (s_app.hold_stage == 1) {
        want = LED_PAIRING;
    } else if (s_app.hold_stage == 2) {
        want = LED_OFF;
    } else if (s_app.hold_stage == 3) {
        want = LED_ON;
    } else if (s_app.ota_running) {
        want = LED_OTA;
    } else if (s_app.last_status != SP_SENSOR_OK || net_disconnected_for_s() > ERROR_WIFI_AFTER_S ||
               cloud_down_s > ERROR_CLOUD_AFTER_S) {
        want = LED_ERROR;
    } else {
        want = LED_NORMAL;
    }
    if (want != s_app.led_current) {
        /* Não interrompe a animação de boot. */
        if (led_get() == LED_BOOT && want == LED_NORMAL) {
            return;
        }
        s_app.led_current = want;
        led_set(want);
    }
}

/* -------------------------------- laço ---------------------------------- */

static void handle_event(app_event_t *ev)
{
    switch (ev->type) {
    case EV_BUTTON:
        handle_button((button_event_t)ev->arg);
        break;
    case EV_CONFIG:
        handle_config(ev->data, ev->len);
        break;
    case EV_CMD:
        handle_cmd(ev->data, ev->len);
        break;
    case EV_CLOUD_CONNECTED:
        s_app.cloud_down_since_us = 0;
        ota_mark_healthy();
        buffer_flush();
        maybe_start_coredump_upload();
        break;
    case EV_COREDUMP_DONE:
        s_app.coredump_running = false;
        break;
    case EV_OTA_DONE:
        s_app.ota_running = false;
        if (s_app.ota_cmd_id[0]) {
            publish_cmd_ack(s_app.ota_cmd_id, ev->arg != OTA_RESULT_ERROR,
                            ev->arg == OTA_RESULT_ERROR ? "OTA_FAILED" : NULL);
            s_app.ota_cmd_id[0] = '\0';
        }
        if (ev->arg == OTA_RESULT_UPDATED) {
            ESP_LOGW(TAG, "reiniciando na nova imagem");
            vTaskDelay(pdMS_TO_TICKS(1000));
            esp_restart();
        }
        break;
    }
    free(ev->data);
}

/* Wi-Fi fora há muito tempo: reinicia com o BLE de recuperação aberto. */
static void check_recovery(bool came_from_recovery)
{
    const recovery_cfg_t rc = {
        .first_after_s = CONFIG_NIVEL_RECOVERY_AFTER_MIN * 60u,
        .retry_after_s = CONFIG_NIVEL_RECOVERY_RETRY_MIN * 60u,
    };
    const recovery_input_t in = {
        .came_from_recovery = came_from_recovery,
        .wifi_down_s = net_disconnected_for_s(),
        .busy = s_app.ota_running || s_app.coredump_running || s_app.hold_stage != 0 || button_is_pressed(),
    };
    if (recovery_due(&rc, &in)) {
        ESP_LOGW(TAG, "sem Wi-Fi ha %" PRIu32 " s: abrindo BLE de recuperacao", in.wifi_down_s);
        storage_set_boot_mode(BOOT_MODE_RECOVERY);
        esp_restart();
    }
}

void app_run(QueueHandle_t button_queue, uint32_t boot_count, bool came_from_recovery)
{
    memset(&s_app, 0, sizeof(s_app));
    s_app.boot_count = boot_count;
    s_app.q = xQueueCreate(16, sizeof(app_event_t));
    s_app.led_current = LED_BOOT;
    s_app.last_status = SP_SENSOR_OK;
    strlcpy(s_app.fw_version, esp_app_get_description()->version, sizeof(s_app.fw_version));
    strlcpy(s_app.reset_reason, reset_reason_str(esp_reset_reason()), sizeof(s_app.reset_reason));
    net_device_id(s_app.device_id, sizeof(s_app.device_id));
    storage_load_config(&s_app.cfg);
    measure_apply_config(&s_app.cfg);
    ESP_ERROR_CHECK(storage_load_creds(&s_app.creds));

    ESP_LOGI(TAG, "%s fw %s boot #%" PRIu32 " (%s), config v%" PRIu32, s_app.device_id, s_app.fw_version,
             boot_count, s_app.reset_reason, s_app.cfg.config_version);

    ota_boot_check(CONFIG_NIVEL_OTA_ROLLBACK_TIMEOUT_S);
    chip_temp_init();
    s_app.coredump_pending = coredump_pending();
    if (s_app.coredump_pending) {
        ESP_LOGW(TAG, "coredump do crash anterior sera enviado ao conectar");
    }
    ESP_ERROR_CHECK(net_start());

    const cloud_handlers_t handlers = {
        .on_connected = on_cloud_connected,
        .on_config = on_cloud_config,
        .on_cmd = on_cloud_cmd,
    };
    /* O cliente MQTT tenta e reconecta sozinho (com backoff) quando o Wi-Fi subir. */
    net_wait_connected(15000);
    ESP_ERROR_CHECK(cloud_start(s_app.creds.mqtt_uri, s_app.device_id, s_app.creds.device_secret,
                                s_app.fw_version, &handlers));
    s_app.cloud_down_since_us = esp_timer_get_time();

    ESP_ERROR_CHECK(esp_task_wdt_add(NULL));

    uint32_t next_measure = 0;
    /* Primeira checagem de OTA 10-40 min após o boot (espalha a carga). */
    uint32_t next_ota = uptime_s() + 600 + (esp_random() % 1800);
    bool cloud_was_connected = false;

    for (;;) {
        esp_task_wdt_reset();

        button_msg_t bm;
        while (xQueueReceive(button_queue, &bm, 0) == pdTRUE) {
            app_event_t ev = {.type = EV_BUTTON, .arg = bm.evt};
            handle_event(&ev);
        }

        uint32_t now = uptime_s();
        uint32_t wait_ms = LOOP_MAX_WAIT_MS;
        if (next_measure > now && (next_measure - now) * 1000u < wait_ms) {
            wait_ms = (next_measure - now) * 1000u;
        }
        /* A fila do botão é verificada a cada ~100 ms para o feedback ser imediato. */
        app_event_t ev;
        if (xQueueReceive(s_app.q, &ev, pdMS_TO_TICKS(wait_ms < 100 ? wait_ms : 100)) == pdTRUE) {
            handle_event(&ev);
        }

        bool connected = cloud_is_connected();
        if (!connected && cloud_was_connected) {
            s_app.cloud_down_since_us = esp_timer_get_time();
        }
        cloud_was_connected = connected;

        now = uptime_s();
        if (now >= next_measure || s_app.measure_now) {
            s_app.measure_now = false;
            measurement_cycle();
            next_measure = uptime_s() + s_app.cfg.measure_interval_s;
        }

        if (now >= next_ota && connected && !s_app.ota_running && !s_app.coredump_running) {
            next_ota = now + CONFIG_NIVEL_OTA_CHECK_INTERVAL_H * 3600u;
            start_ota(NULL);
        }

        check_recovery(came_from_recovery);
        update_led();
    }
}
