#include "provisioning.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "claim.h"
#include "esp_log.h"
#include "esp_mac.h"
#include "esp_srp.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/event_groups.h"
#include "net.h"
#include "prov_fsm.h"
#include "sp_level.h"
#include "storage.h"
#include "wifi_provisioning/manager.h"
#include "wifi_provisioning/scheme_ble.h"

static const char *TAG = "prov";

/* UUID 108576ea-105e-4610-9c96-bdd4dccad1d6 em ordem little-endian. */
static uint8_t SERVICE_UUID[16] = {
    0xd6, 0xd1, 0xca, 0xdc, 0xd4, 0xbd, 0x96, 0x9c,
    0x10, 0x46, 0x5e, 0x10, 0xea, 0x76, 0x85, 0x10,
};

#define SRP_USERNAME "wifiprov" /* padrão das bibliotecas da Espressif */
#define SALT_LEN 16

/* Algo mudou e o laço de prov_run() deve reavaliar. É limpo ao ser lido: esperar
 * por um bit que continua ligado faria o laço girar sem pausa até o watchdog. */
#define BIT_WAKE BIT0

static const prov_config_t *s_cfg;
static EventGroupHandle_t s_events;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static prov_fsm_t s_fsm; /* protegido por s_lock */
static char s_claim_token[160];
static char s_api_base[128];

/* Muda a máquina de estados sob o lock e acorda o laço. */
#define FSM(call)                              \
    do {                                       \
        portENTER_CRITICAL(&s_lock);           \
        call;                                  \
        portEXIT_CRITICAL(&s_lock);            \
        xEventGroupSetBits(s_events, BIT_WAKE); \
    } while (0)

/* --------------------------- utilitários JSON --------------------------- */

static esp_err_t reply_json(cJSON *obj, uint8_t **outbuf, ssize_t *outlen)
{
    char *s = cJSON_PrintUnformatted(obj);
    cJSON_Delete(obj);
    if (!s) {
        return ESP_ERR_NO_MEM;
    }
    *outbuf = (uint8_t *)s; /* liberado pelo protocomm com free() */
    *outlen = (ssize_t)strlen(s);
    return ESP_OK;
}

static esp_err_t reply_error(const char *code, uint8_t **outbuf, ssize_t *outlen)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddBoolToObject(o, "ok", false);
    cJSON_AddStringToObject(o, "error", code);
    return reply_json(o, outbuf, outlen);
}

static esp_err_t reply_ok(uint8_t **outbuf, ssize_t *outlen)
{
    cJSON *o = cJSON_CreateObject();
    cJSON_AddBoolToObject(o, "ok", true);
    return reply_json(o, outbuf, outlen);
}

/* ------------------------------ endpoints ------------------------------- */

static esp_err_t ep_dev_info(uint32_t sid, const uint8_t *in, ssize_t inlen, uint8_t **out,
                             ssize_t *outlen, void *priv)
{
    (void)sid; (void)in; (void)inlen; (void)priv;
    FSM(prov_fsm_activity(&s_fsm, esp_timer_get_time()));
    wifi_prov_sta_state_t ws = WIFI_PROV_STA_DISCONNECTED;
    wifi_prov_mgr_get_wifi_state(&ws);
    static const char *WS[] = {"CONNECTING", "CONNECTED", "DISCONNECTED", "CONN_ATTEMPT_FAILED"};

    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "device_id", s_cfg->device_id);
    cJSON_AddStringToObject(o, "fw_version", s_cfg->fw_version);
    cJSON_AddStringToObject(o, "wifi_state", (unsigned)ws < 4u ? WS[ws] : "UNKNOWN");
    cJSON_AddBoolToObject(o, "claimed", storage_has_creds());
    return reply_json(o, out, outlen);
}

static esp_err_t ep_calib(uint32_t sid, const uint8_t *in, ssize_t inlen, uint8_t **out,
                          ssize_t *outlen, void *priv)
{
    (void)sid; (void)priv;
    FSM(prov_fsm_activity(&s_fsm, esp_timer_get_time()));
    cJSON *req = cJSON_ParseWithLength((const char *)in, (size_t)inlen);
    const cJSON *op = cJSON_GetObjectItemCaseSensitive(req, "op");
    esp_err_t ret;

    if (cJSON_IsString(op) && strcmp(op->valuestring, "measure") == 0) {
        prov_live_t live = {0};
        if (s_cfg->get_live) {
            s_cfg->get_live(&live, s_cfg->ctx);
        }
        cJSON *o = cJSON_CreateObject();
        cJSON_AddBoolToObject(o, "ok", live.valid);
        if (live.valid) {
            cJSON_AddStringToObject(o, "sensor_status", sp_sensor_status_str(live.status));
            if (live.status == SP_SENSOR_OK) {
                cJSON_AddNumberToObject(o, "distance_mm", (double)live.distance_mm);
                cJSON_AddNumberToObject(o, "stddev_mm", (double)live.stddev_mm);
            } else {
                cJSON_AddNullToObject(o, "distance_mm");
            }
            cJSON_AddNumberToObject(o, "age_ms", live.age_ms);
        } else {
            cJSON_AddStringToObject(o, "error", "NO_MEASUREMENT_YET");
        }
        ret = reply_json(o, out, outlen);
    } else if (cJSON_IsString(op) && strcmp(op->valuestring, "set") == 0) {
        const cJSON *de = cJSON_GetObjectItemCaseSensitive(req, "d_empty_mm");
        const cJSON *df = cJSON_GetObjectItemCaseSensitive(req, "d_full_mm");
        sp_calibration_t cal = {0};
        if (cJSON_IsNumber(de) && cJSON_IsNumber(df) && de->valuedouble >= 0 && df->valuedouble >= 0 &&
            de->valuedouble <= 65535 && df->valuedouble <= 65535) {
            cal.d_empty_mm = (uint16_t)de->valuedouble;
            cal.d_full_mm = (uint16_t)df->valuedouble;
        }
        if (sp_calibration_validate(&cal) != SP_OK) {
            ret = reply_error("INVALID_CALIBRATION", out, outlen);
        } else if (s_cfg->on_calibration &&
                   s_cfg->on_calibration(cal.d_empty_mm, cal.d_full_mm, s_cfg->ctx) != ESP_OK) {
            ret = reply_error("STORAGE_ERROR", out, outlen);
        } else {
            ret = reply_ok(out, outlen);
        }
    } else {
        ret = reply_error("INVALID_OP", out, outlen);
    }
    cJSON_Delete(req);
    return ret;
}

static esp_err_t ep_claim(uint32_t sid, const uint8_t *in, ssize_t inlen, uint8_t **out,
                          ssize_t *outlen, void *priv)
{
    (void)sid; (void)priv;
    cJSON *req = cJSON_ParseWithLength((const char *)in, (size_t)inlen);
    const cJSON *tok = cJSON_GetObjectItemCaseSensitive(req, "claim_token");
    const cJSON *api = cJSON_GetObjectItemCaseSensitive(req, "api_base");
    esp_err_t ret;
    if (!cJSON_IsString(tok) || strlen(tok->valuestring) == 0 ||
        strlen(tok->valuestring) >= sizeof(s_claim_token)) {
        ret = reply_error("INVALID_TOKEN", out, outlen);
    } else if (cJSON_IsString(api) && (strncmp(api->valuestring, "https://", 8) != 0 ||
                                       strlen(api->valuestring) >= sizeof(s_api_base))) {
        ret = reply_error("INVALID_API_BASE", out, outlen);
    } else {
        portENTER_CRITICAL(&s_lock);
        strlcpy(s_claim_token, tok->valuestring, sizeof(s_claim_token));
        if (cJSON_IsString(api)) {
            strlcpy(s_api_base, api->valuestring, sizeof(s_api_base));
        }
        prov_fsm_claim_received(&s_fsm, esp_timer_get_time());
        portEXIT_CRITICAL(&s_lock);
        xEventGroupSetBits(s_events, BIT_WAKE);
        ret = reply_ok(out, outlen);
    }
    cJSON_Delete(req);
    return ret;
}

/* Permite escolher outra rede depois que uma já foi aceita (ex.: conectou, mas
 * sem internet). O gerenciador recusa um segundo prov-config nesse estado. */
static esp_err_t ep_wifi_reset(uint32_t sid, const uint8_t *in, ssize_t inlen, uint8_t **out,
                               ssize_t *outlen, void *priv)
{
    (void)sid; (void)in; (void)inlen; (void)priv;
    portENTER_CRITICAL(&s_lock);
    bool bound = s_fsm.state == PROV_ST_CLOUD_BOUND;
    portEXIT_CRITICAL(&s_lock);
    if (bound) {
        return reply_error("ALREADY_BOUND", out, outlen);
    }
    if (wifi_prov_mgr_reset_sm_state_for_reprovision() != ESP_OK) {
        return reply_error("WIFI_RESET_FAILED", out, outlen);
    }
    FSM(prov_fsm_wifi_reset(&s_fsm, esp_timer_get_time()));
    return reply_ok(out, outlen);
}

static esp_err_t ep_status(uint32_t sid, const uint8_t *in, ssize_t inlen, uint8_t **out,
                           ssize_t *outlen, void *priv)
{
    (void)sid; (void)in; (void)inlen; (void)priv;
    const char *detail = NULL; /* sempre uma constante: vale fora do lock */
    portENTER_CRITICAL(&s_lock);
    prov_state_t st = prov_fsm_read_status(&s_fsm, &detail);
    portEXIT_CRITICAL(&s_lock);

    cJSON *o = cJSON_CreateObject();
    cJSON_AddStringToObject(o, "state", prov_state_str(st));
    if (detail) {
        cJSON_AddStringToObject(o, "detail", detail);
    } else {
        cJSON_AddNullToObject(o, "detail");
    }
    return reply_json(o, out, outlen);
}

/* ------------------------- eventos do gerenciador ----------------------- */

static void prov_event_cb(void *user_data, wifi_prov_cb_event_t event, void *data)
{
    (void)user_data;
    switch (event) {
    case WIFI_PROV_START:
        ESP_LOGI(TAG, "provisionamento iniciado");
        break;
    case WIFI_PROV_CRED_RECV: {
        const wifi_sta_config_t *sta = data;
        ESP_LOGI(TAG, "credenciais recebidas para SSID '%s'", (const char *)sta->ssid);
        FSM(prov_fsm_cred_recv(&s_fsm, esp_timer_get_time()));
        break;
    }
    case WIFI_PROV_CRED_FAIL: {
        const wifi_prov_sta_fail_reason_t *r = data;
        bool auth = *r == WIFI_PROV_STA_AUTH_ERROR;
        ESP_LOGW(TAG, "Wi-Fi recusado: %s", auth ? "senha" : "rede nao encontrada");
        FSM(prov_fsm_wifi_fail(&s_fsm, auth));
        /* Permite que o app envie novas credenciais na mesma sessão. Isto apaga
         * a rede gravada; a anterior volta pela cópia de net_wifi_backup(). */
        wifi_prov_mgr_reset_sm_state_on_failure();
        break;
    }
    case WIFI_PROV_CRED_SUCCESS:
        ESP_LOGI(TAG, "Wi-Fi conectado");
        FSM(prov_fsm_wifi_ok(&s_fsm));
        break;
    case WIFI_PROV_END:
        ESP_LOGI(TAG, "provisionamento encerrado");
        break;
    default:
        break;
    }
}

/* -------------------- salt/verifier do SRP (Security 2) ------------------ */

typedef struct {
    uint32_t pop_hash;
    uint16_t salt_len;
    uint16_t verifier_len;
    char     salt[SALT_LEN];
    char     verifier[384];
} srp_cache_t;

static uint32_t fnv1a(const char *s)
{
    uint32_t h = 2166136261u;
    while (*s) {
        h = (h ^ (uint8_t)*s++) * 16777619u;
    }
    return h;
}

static esp_err_t get_sec2_params(const char *pop, srp_cache_t *cache)
{
    size_t len = sizeof(*cache);
    if (storage_prov_get_blob("srp", cache, &len) == ESP_OK && len == sizeof(*cache) &&
        cache->pop_hash == fnv1a(pop)) {
        return ESP_OK;
    }
    ESP_LOGI(TAG, "gerando salt/verifier SRP (uma vez)...");
    char *salt = NULL, *verifier = NULL;
    int verifier_len = 0;
    esp_err_t err = esp_srp_gen_salt_verifier(SRP_USERNAME, strlen(SRP_USERNAME), pop, strlen(pop),
                                              &salt, SALT_LEN, &verifier, &verifier_len);
    if (err != ESP_OK) {
        return err;
    }
    if (verifier_len <= 0 || (size_t)verifier_len > sizeof(cache->verifier)) {
        free(salt);
        free(verifier);
        return ESP_ERR_INVALID_SIZE;
    }
    memset(cache, 0, sizeof(*cache));
    cache->pop_hash = fnv1a(pop);
    cache->salt_len = SALT_LEN;
    cache->verifier_len = (uint16_t)verifier_len;
    memcpy(cache->salt, salt, SALT_LEN);
    memcpy(cache->verifier, verifier, (size_t)verifier_len);
    free(salt);
    free(verifier);
    storage_prov_set_blob("srp", cache, sizeof(*cache));
    return ESP_OK;
}

/* --------------------------------- run ---------------------------------- */

static void do_claim(void)
{
    char token[sizeof(s_claim_token)];
    char api[sizeof(s_api_base)];
    portENTER_CRITICAL(&s_lock);
    memcpy(token, s_claim_token, sizeof(token));
    memcpy(api, s_api_base, sizeof(api));
    portEXIT_CRITICAL(&s_lock);

    cloud_creds_t creds;
    claim_result_t r = claim_device(api, s_cfg->device_id, token, s_cfg->fw_version, &creds);
    if (r == CLAIM_OK && storage_save_creds(&creds) != ESP_OK) {
        r = CLAIM_STORAGE_ERROR;
    }
    ESP_LOGI(TAG, "vinculo: %s", r == CLAIM_OK ? "OK" : claim_result_str(r));
    FSM(prov_fsm_claim_result(&s_fsm, r, esp_timer_get_time()));
}

esp_err_t prov_run(const prov_config_t *cfg)
{
    s_cfg = cfg;
    s_events = xEventGroupCreate();
    if (!s_events) {
        return ESP_ERR_NO_MEM;
    }
    strlcpy(s_api_base, cfg->default_api_base ? cfg->default_api_base : "", sizeof(s_api_base));
    prov_fsm_init(&s_fsm, storage_has_creds(), cfg->timeout_s, esp_timer_get_time());
    if (net_wifi_backup() != ESP_OK) {
        ESP_LOGE(TAG, "nao foi possivel guardar a rede Wi-Fi atual");
    }

    char pop[16];
    ESP_ERROR_CHECK(storage_get_pop(pop, sizeof(pop)));
    static srp_cache_t srp; /* precisa viver enquanto o provisionamento roda */
    ESP_ERROR_CHECK(get_sec2_params(pop, &srp));
    wifi_prov_security2_params_t sec2 = {
        .salt = srp.salt,
        .salt_len = srp.salt_len,
        .verifier = srp.verifier,
        .verifier_len = srp.verifier_len,
    };

    const wifi_prov_mgr_config_t mcfg = {
        .scheme = wifi_prov_scheme_ble,
        .scheme_event_handler = WIFI_PROV_SCHEME_BLE_EVENT_HANDLER_FREE_BTDM,
        .app_event_handler = {.event_cb = prov_event_cb, .user_data = NULL},
    };
    ESP_ERROR_CHECK(wifi_prov_mgr_init(mcfg));
    /* Mantém o BLE após o Wi-Fi conectar: ainda falta o claim e o status. */
    ESP_ERROR_CHECK(wifi_prov_mgr_disable_auto_stop(1000));
    wifi_prov_scheme_ble_set_service_uuid(SERVICE_UUID);
    wifi_prov_mgr_set_app_info("nivel", cfg->fw_version, NULL, 0);

    /* Na recuperação o BLE abre sozinho (sem ninguém apertar o botão): só o
     * Wi-Fi pode mudar. Calibração e vínculo exigem o pareamento pelo botão. */
    ESP_ERROR_CHECK(wifi_prov_mgr_endpoint_create("dev-info"));
    ESP_ERROR_CHECK(wifi_prov_mgr_endpoint_create("status"));
    ESP_ERROR_CHECK(wifi_prov_mgr_endpoint_create("wifi-reset"));
    if (!cfg->recovery) {
        ESP_ERROR_CHECK(wifi_prov_mgr_endpoint_create("calib"));
        ESP_ERROR_CHECK(wifi_prov_mgr_endpoint_create("claim"));
    }

    uint8_t mac[6];
    esp_read_mac(mac, ESP_MAC_WIFI_STA);
    char name[16];
    snprintf(name, sizeof(name), "NIVEL-%02X%02X", mac[4], mac[5]);

    ESP_ERROR_CHECK(wifi_prov_mgr_start_provisioning(WIFI_PROV_SECURITY_2, &sec2, name, NULL));
    wifi_prov_mgr_endpoint_register("dev-info", ep_dev_info, NULL);
    wifi_prov_mgr_endpoint_register("status", ep_status, NULL);
    wifi_prov_mgr_endpoint_register("wifi-reset", ep_wifi_reset, NULL);
    if (!cfg->recovery) {
        wifi_prov_mgr_endpoint_register("calib", ep_calib, NULL);
        wifi_prov_mgr_endpoint_register("claim", ep_claim, NULL);
    }
    ESP_LOGI(TAG, "anunciando '%s' (PoP na etiqueta)%s", name, cfg->recovery ? " [recuperacao: so Wi-Fi]" : "");

    esp_err_t result = ESP_ERR_TIMEOUT;
    bool backup_discarded = false;
    for (;;) {
        portENTER_CRITICAL(&s_lock);
        prov_action_t act = prov_fsm_next(&s_fsm, esp_timer_get_time());
        bool bound = s_fsm.state == PROV_ST_CLOUD_BOUND;
        portEXIT_CRITICAL(&s_lock);

        if (bound && !backup_discarded) {
            /* Já, e não na saída: o usuário pode tirar o aparelho da tomada aqui. */
            net_wifi_backup_discard();
            backup_discarded = true;
        }
        if (act == PROV_ACT_CLAIM) {
            do_claim();
            continue;
        }
        if (act == PROV_ACT_EXIT_OK) {
            result = ESP_OK;
            break;
        }
        if (act == PROV_ACT_EXIT_TIMEOUT) {
            ESP_LOGW(TAG, "prazo de pareamento expirou");
            break;
        }
        xEventGroupWaitBits(s_events, BIT_WAKE, pdTRUE, pdFALSE, pdMS_TO_TICKS(500));
    }

    portENTER_CRITICAL(&s_lock);
    bool keep = prov_fsm_keep_new_wifi(&s_fsm);
    portEXIT_CRITICAL(&s_lock);
    if (keep) {
        net_wifi_backup_discard();
    } /* senão, a rede anterior volta no próximo boot (net_wifi_restore_backup) */

    wifi_prov_mgr_stop_provisioning();
    vTaskDelay(pdMS_TO_TICKS(1500));
    wifi_prov_mgr_deinit();
    return result;
}
