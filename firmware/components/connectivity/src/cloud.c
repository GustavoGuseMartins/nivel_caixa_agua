#include "cloud.h"

#include <stdio.h>
#include <string.h>

#include "backoff.h"
#include "esp_crt_bundle.h"
#include "esp_log.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "mqtt_client.h"

static const char *TAG = "cloud";

#define TOPIC_MAX 96
#define BIT_CONNECTED  BIT0
#define BIT_PUBLISHED  BIT1

static esp_mqtt_client_handle_t s_client;
static EventGroupHandle_t s_events;
static esp_timer_handle_t s_reconnect_timer;
static backoff_t s_backoff;
static cloud_handlers_t s_handlers;
static char s_device_id[32];
static char s_fw_version[32];
static char s_lwt_topic[TOPIC_MAX];
static char s_cfg_topic[TOPIC_MAX];
static char s_cmd_topic[TOPIC_MAX];
static int s_shutdown_msg_id = -1;
static bool s_stopping;

static const char LWT_PAYLOAD[] = "{\"state\":\"offline\"}";

static void topic_for(char *out, size_t len, const char *sub)
{
    snprintf(out, len, "v1/devices/%s/%s", s_device_id, sub);
}

static void reconnect_cb(void *arg)
{
    (void)arg;
    if (s_client && !s_stopping) {
        esp_mqtt_client_reconnect(s_client);
    }
}

static void schedule_reconnect(void)
{
    uint32_t delay = backoff_next_ms(&s_backoff, esp_random());
    ESP_LOGW(TAG, "MQTT desconectado; nova tentativa em %lu ms", (unsigned long)delay);
    esp_timer_stop(s_reconnect_timer);
    esp_timer_start_once(s_reconnect_timer, (uint64_t)delay * 1000u);
}

static bool topic_is(const esp_mqtt_event_t *e, const char *topic)
{
    size_t n = strlen(topic);
    return e->topic_len == (int)n && memcmp(e->topic, topic, n) == 0;
}

static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    (void)base;
    esp_mqtt_event_handle_t e = data;

    switch ((esp_mqtt_event_id_t)id) {
    case MQTT_EVENT_CONNECTED: {
        ESP_LOGI(TAG, "conectado ao broker");
        backoff_reset(&s_backoff);
        xEventGroupSetBits(s_events, BIT_CONNECTED);
        char online[96];
        snprintf(online, sizeof(online), "{\"state\":\"online\",\"fw_version\":\"%s\"}", s_fw_version);
        esp_mqtt_client_publish(s_client, s_lwt_topic, online, 0, 1, 1);
        esp_mqtt_client_subscribe(s_client, s_cfg_topic, 1);
        esp_mqtt_client_subscribe(s_client, s_cmd_topic, 1);
        if (s_handlers.on_connected) {
            s_handlers.on_connected(s_handlers.ctx);
        }
        break;
    }
    case MQTT_EVENT_DISCONNECTED:
        xEventGroupClearBits(s_events, BIT_CONNECTED);
        if (!s_stopping) {
            schedule_reconnect();
        }
        break;
    case MQTT_EVENT_PUBLISHED:
        if (e->msg_id == s_shutdown_msg_id) {
            xEventGroupSetBits(s_events, BIT_PUBLISHED);
        }
        break;
    case MQTT_EVENT_DATA:
        if (e->current_data_offset != 0 || e->data_len != e->total_data_len) {
            ESP_LOGW(TAG, "mensagem fragmentada (%d bytes) ignorada", e->total_data_len);
            break;
        }
        if (topic_is(e, s_cfg_topic) && s_handlers.on_config) {
            s_handlers.on_config(e->data, e->data_len, s_handlers.ctx);
        } else if (topic_is(e, s_cmd_topic) && s_handlers.on_cmd) {
            s_handlers.on_cmd(e->data, e->data_len, s_handlers.ctx);
        }
        break;
    case MQTT_EVENT_ERROR:
        if (e->error_handle && e->error_handle->error_type == MQTT_ERROR_TYPE_CONNECTION_REFUSED) {
            ESP_LOGE(TAG, "broker recusou a conexao (codigo %d): credenciais?",
                     e->error_handle->connect_return_code);
        }
        break;
    default:
        break;
    }
}

esp_err_t cloud_start(const char *uri, const char *device_id, const char *secret,
                      const char *fw_version, const cloud_handlers_t *handlers)
{
    if (s_client) {
        return ESP_ERR_INVALID_STATE;
    }
    strlcpy(s_device_id, device_id, sizeof(s_device_id));
    strlcpy(s_fw_version, fw_version, sizeof(s_fw_version));
    topic_for(s_lwt_topic, sizeof(s_lwt_topic), "status");
    topic_for(s_cfg_topic, sizeof(s_cfg_topic), "config");
    topic_for(s_cmd_topic, sizeof(s_cmd_topic), "cmd");
    if (handlers) {
        s_handlers = *handlers;
    }

    s_events = xEventGroupCreate();
    if (!s_events) {
        return ESP_ERR_NO_MEM;
    }
    backoff_init(&s_backoff, 2000, 300000, 20);
    const esp_timer_create_args_t targs = {.callback = reconnect_cb, .name = "mqtt_rc"};
    esp_err_t err = esp_timer_create(&targs, &s_reconnect_timer);
    if (err != ESP_OK) {
        return err;
    }

    const esp_mqtt_client_config_t cfg = {
        .broker.address.uri = uri,
        .broker.verification.crt_bundle_attach = esp_crt_bundle_attach,
        .credentials.client_id = s_device_id,
        .credentials.username = s_device_id,
        .credentials.authentication.password = secret,
        .session.keepalive = 60,
        .session.last_will = {
            .topic = s_lwt_topic,
            .msg = LWT_PAYLOAD,
            .msg_len = sizeof(LWT_PAYLOAD) - 1,
            .qos = 1,
            .retain = 1,
        },
        .network.disable_auto_reconnect = true,
        .network.timeout_ms = 10000,
        .buffer.size = 2048,
        .task.stack_size = 6144,
    };

    s_client = esp_mqtt_client_init(&cfg);
    if (!s_client) {
        return ESP_FAIL;
    }
    esp_mqtt_client_register_event(s_client, ESP_EVENT_ANY_ID, on_event, NULL);
    return esp_mqtt_client_start(s_client);
}

bool cloud_is_connected(void)
{
    return s_events && (xEventGroupGetBits(s_events) & BIT_CONNECTED);
}

esp_err_t cloud_publish(const char *subtopic, const char *payload, int qos, bool retain)
{
    if (!cloud_is_connected()) {
        return ESP_ERR_INVALID_STATE;
    }
    char topic[TOPIC_MAX];
    topic_for(topic, sizeof(topic), subtopic);
    int id = esp_mqtt_client_publish(s_client, topic, payload, 0, qos, retain ? 1 : 0);
    return id < 0 ? ESP_FAIL : ESP_OK;
}

esp_err_t cloud_publish_shutdown(uint32_t timeout_ms)
{
    if (!cloud_is_connected()) {
        return ESP_ERR_INVALID_STATE;
    }
    xEventGroupClearBits(s_events, BIT_PUBLISHED);
    s_shutdown_msg_id = esp_mqtt_client_publish(s_client, s_lwt_topic, "{\"state\":\"shutdown\"}", 0, 1, 1);
    if (s_shutdown_msg_id < 0) {
        return ESP_FAIL;
    }
    EventBits_t b = xEventGroupWaitBits(s_events, BIT_PUBLISHED, pdTRUE, pdTRUE, pdMS_TO_TICKS(timeout_ms));
    return (b & BIT_PUBLISHED) ? ESP_OK : ESP_ERR_TIMEOUT;
}

void cloud_stop(void)
{
    if (!s_client) {
        return;
    }
    s_stopping = true;
    esp_timer_stop(s_reconnect_timer);
    /* Desconexão limpa: o broker NÃO publica o Last Will. */
    esp_mqtt_client_disconnect(s_client);
    esp_mqtt_client_stop(s_client);
}
