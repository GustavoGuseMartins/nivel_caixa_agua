#include "net.h"

#include <stdio.h>
#include <string.h>
#include <time.h>

#include "backoff.h"
#include "esp_event.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_netif.h"
#include "esp_netif_sntp.h"
#include "esp_random.h"
#include "esp_timer.h"
#include "esp_wifi.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "nvs.h"
#include "storage.h"

static const char *TAG = "net";

#define BIT_CONNECTED BIT0
#define MIN_VALID_EPOCH 1700000000

static EventGroupHandle_t s_events;
static esp_timer_handle_t s_reconnect_timer;
static backoff_t s_backoff;
static bool s_manage_reconnect;
static bool s_sntp_started;
static int64_t s_disconnected_since_us;

static void reconnect_cb(void *arg)
{
    (void)arg;
    ESP_LOGI(TAG, "reconectando Wi-Fi");
    esp_wifi_connect();
}

static void schedule_reconnect(void)
{
    uint32_t delay = backoff_next_ms(&s_backoff, esp_random());
    ESP_LOGW(TAG, "Wi-Fi desconectado; nova tentativa em %lu ms", (unsigned long)delay);
    esp_timer_stop(s_reconnect_timer);
    esp_timer_start_once(s_reconnect_timer, (uint64_t)delay * 1000u);
}

static void start_sntp(void)
{
    if (s_sntp_started) {
        return;
    }
    esp_sntp_config_t cfg = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
    if (esp_netif_sntp_init(&cfg) == ESP_OK) {
        s_sntp_started = true;
    }
}

static void on_event(void *arg, esp_event_base_t base, int32_t id, void *data)
{
    (void)arg;
    if (base == WIFI_EVENT && id == WIFI_EVENT_STA_START) {
        if (s_manage_reconnect) {
            esp_wifi_connect();
        }
    } else if (base == WIFI_EVENT && id == WIFI_EVENT_STA_DISCONNECTED) {
        const wifi_event_sta_disconnected_t *d = data;
        xEventGroupClearBits(s_events, BIT_CONNECTED);
        if (s_disconnected_since_us == 0) {
            s_disconnected_since_us = esp_timer_get_time();
        }
        ESP_LOGW(TAG, "desconectado (motivo %d)", d ? d->reason : -1);
        if (s_manage_reconnect) {
            schedule_reconnect();
        }
    } else if (base == IP_EVENT && id == IP_EVENT_STA_GOT_IP) {
        const ip_event_got_ip_t *e = data;
        ESP_LOGI(TAG, "IP " IPSTR, IP2STR(&e->ip_info.ip));
        backoff_reset(&s_backoff);
        s_disconnected_since_us = 0;
        xEventGroupSetBits(s_events, BIT_CONNECTED);
        start_sntp();
    }
}

esp_err_t net_init(bool manage_reconnect)
{
    s_manage_reconnect = manage_reconnect;
    s_events = xEventGroupCreate();
    if (!s_events) {
        return ESP_ERR_NO_MEM;
    }
    backoff_init(&s_backoff, 1000, 300000, 20);

    const esp_timer_create_args_t targs = {.callback = reconnect_cb, .name = "wifi_rc"};
    ESP_ERROR_CHECK(esp_timer_create(&targs, &s_reconnect_timer));

    ESP_ERROR_CHECK(esp_netif_init());
    ESP_ERROR_CHECK(esp_event_loop_create_default());
    esp_netif_create_default_wifi_sta();

    wifi_init_config_t cfg = WIFI_INIT_CONFIG_DEFAULT();
    ESP_ERROR_CHECK(esp_wifi_init(&cfg));
    ESP_ERROR_CHECK(esp_event_handler_register(WIFI_EVENT, ESP_EVENT_ANY_ID, on_event, NULL));
    ESP_ERROR_CHECK(esp_event_handler_register(IP_EVENT, IP_EVENT_STA_GOT_IP, on_event, NULL));
    ESP_ERROR_CHECK(esp_wifi_set_mode(WIFI_MODE_STA));
    s_disconnected_since_us = esp_timer_get_time();
    return ESP_OK;
}

bool net_has_wifi_credentials(void)
{
    wifi_config_t wc;
    if (esp_wifi_get_config(WIFI_IF_STA, &wc) != ESP_OK) {
        return false;
    }
    return wc.sta.ssid[0] != '\0';
}

esp_err_t net_start(void)
{
    /* Modem sleep: o rádio dorme entre beacons, mantendo a conexão. */
    esp_wifi_set_ps(WIFI_PS_MIN_MODEM);
    return esp_wifi_start();
}

bool net_is_connected(void)
{
    return s_events && (xEventGroupGetBits(s_events) & BIT_CONNECTED);
}

bool net_wait_connected(uint32_t timeout_ms)
{
    if (!s_events) {
        return false;
    }
    EventBits_t b = xEventGroupWaitBits(s_events, BIT_CONNECTED, pdFALSE, pdTRUE, pdMS_TO_TICKS(timeout_ms));
    return (b & BIT_CONNECTED) != 0;
}

uint32_t net_disconnected_for_s(void)
{
    if (net_is_connected() || s_disconnected_since_us == 0) {
        return 0;
    }
    return (uint32_t)((esp_timer_get_time() - s_disconnected_since_us) / 1000000);
}

int net_rssi(void)
{
    wifi_ap_record_t ap;
    if (esp_wifi_sta_get_ap_info(&ap) != ESP_OK) {
        return -127;
    }
    return ap.rssi;
}

bool net_time_valid(void)
{
    return time(NULL) > MIN_VALID_EPOCH;
}

void net_device_id(char *buf, size_t len)
{
    uint8_t mac[6] = {0};
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    snprintf(buf, len, "esp32c3_%02x%02x%02x%02x%02x%02x", mac[0], mac[1], mac[2], mac[3], mac[4], mac[5]);
}

#define KEY_WIFI_BACKUP "wifi_bak"

esp_err_t net_wifi_backup(void)
{
    wifi_config_t wc;
    esp_err_t err = esp_wifi_get_config(WIFI_IF_STA, &wc);
    if (err != ESP_OK || wc.sta.ssid[0] == '\0') {
        return err;
    }
    return storage_prov_set_blob(KEY_WIFI_BACKUP, &wc.sta, sizeof(wc.sta));
}

esp_err_t net_wifi_backup_discard(void)
{
    return storage_prov_erase(KEY_WIFI_BACKUP);
}

esp_err_t net_wifi_restore_backup(void)
{
    wifi_config_t old = {0};
    size_t len = sizeof(old.sta);
    esp_err_t err = storage_prov_get_blob(KEY_WIFI_BACKUP, &old.sta, &len);
    if (err == ESP_ERR_NVS_NOT_FOUND) {
        return ESP_OK;
    }
    if (err == ESP_OK && len == sizeof(old.sta)) {
        ESP_LOGW(TAG, "troca de Wi-Fi nao concluida: voltando para '%.32s'", (const char *)old.sta.ssid);
        err = esp_wifi_set_config(WIFI_IF_STA, &old);
        if (err != ESP_OK) {
            return err; /* a cópia fica para o próximo boot */
        }
    }
    return net_wifi_backup_discard();
}

esp_err_t net_forget_wifi(void)
{
    net_wifi_backup_discard();
    return esp_wifi_restore();
}
