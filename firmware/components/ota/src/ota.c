#include "ota.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_ota_ops.h"
#include "esp_timer.h"
#include "mbedtls/sha256.h"
#include "nvs.h"
#include "semver.h"

static const char *TAG = "ota";

#define CHUNK 2048

static esp_timer_handle_t s_rollback_timer;
static bool s_pending;

typedef struct {
    char     version[32];
    char     url[256];
    char     sha256[65];
    uint32_t size;
} release_t;

/* ------------------------------------------------------------------------ */

static esp_err_t fetch_latest(const ota_params_t *p, release_t *rel, bool *available)
{
    *available = false;
    char url[256];
    snprintf(url, sizeof(url), "%s/v1/device-api/firmware/latest?channel=%s", p->api_base,
             p->beta_channel ? "beta" : "stable");

    const esp_http_client_config_t cfg = {
        .url = url,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .username = p->device_id,
        .password = p->device_secret,
        .auth_type = HTTP_AUTH_TYPE_BASIC,
        .timeout_ms = 15000,
    };
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (!c) {
        return ESP_FAIL;
    }
    esp_err_t ret = ESP_FAIL;
    char *buf = calloc(1, 1025);
    if (buf && esp_http_client_open(c, 0) == ESP_OK) {
        esp_http_client_fetch_headers(c);
        int status = esp_http_client_get_status_code(c);
        int n = esp_http_client_read_response(c, buf, 1024);
        buf[n > 0 ? n : 0] = '\0';
        if (status == 204) {
            ret = ESP_OK;
        } else if (status == 200) {
            cJSON *j = cJSON_Parse(buf);
            const cJSON *v = cJSON_GetObjectItemCaseSensitive(j, "version");
            const cJSON *u = cJSON_GetObjectItemCaseSensitive(j, "url");
            const cJSON *h = cJSON_GetObjectItemCaseSensitive(j, "sha256");
            const cJSON *s = cJSON_GetObjectItemCaseSensitive(j, "size");
            if (cJSON_IsString(v) && cJSON_IsString(u) && cJSON_IsString(h) && cJSON_IsNumber(s) &&
                strlen(v->valuestring) < sizeof(rel->version) && strlen(u->valuestring) < sizeof(rel->url) &&
                strlen(h->valuestring) == 64 && strncmp(u->valuestring, "https://", 8) == 0 &&
                s->valuedouble > 0) {
                strlcpy(rel->version, v->valuestring, sizeof(rel->version));
                strlcpy(rel->url, u->valuestring, sizeof(rel->url));
                strlcpy(rel->sha256, h->valuestring, sizeof(rel->sha256));
                rel->size = (uint32_t)s->valuedouble;
                *available = true;
                ret = ESP_OK;
            } else {
                ESP_LOGE(TAG, "resposta de versao invalida");
            }
            cJSON_Delete(j);
        } else {
            ESP_LOGE(TAG, "firmware/latest: HTTP %d", status);
        }
    }
    esp_http_client_close(c);
    esp_http_client_cleanup(c);
    free(buf);
    return ret;
}

static void to_hex(const uint8_t *in, size_t n, char *out)
{
    static const char hex[] = "0123456789abcdef";
    for (size_t i = 0; i < n; i++) {
        out[2 * i] = hex[in[i] >> 4];
        out[2 * i + 1] = hex[in[i] & 0xF];
    }
    out[2 * n] = '\0';
}

static esp_err_t download_and_flash(const release_t *rel)
{
    const esp_partition_t *target = esp_ota_get_next_update_partition(NULL);
    if (!target) {
        return ESP_ERR_NOT_FOUND;
    }
    if (rel->size > target->size) {
        ESP_LOGE(TAG, "imagem (%lu) maior que a particao (%lu)", (unsigned long)rel->size,
                 (unsigned long)target->size);
        return ESP_ERR_INVALID_SIZE;
    }

    const esp_http_client_config_t cfg = {
        .url = rel->url,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .timeout_ms = 20000,
        .keep_alive_enable = true,
    };
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (!c) {
        return ESP_FAIL;
    }

    esp_err_t err = ESP_FAIL;
    esp_ota_handle_t ota = 0;
    bool ota_begun = false;
    mbedtls_sha256_context sha;
    mbedtls_sha256_init(&sha);
    uint8_t *buf = malloc(CHUNK);
    uint32_t total = 0;

    if (!buf || esp_http_client_open(c, 0) != ESP_OK) {
        goto out;
    }
    esp_http_client_fetch_headers(c);
    if (esp_http_client_get_status_code(c) != 200) {
        ESP_LOGE(TAG, "download: HTTP %d", esp_http_client_get_status_code(c));
        goto out;
    }
    err = esp_ota_begin(target, OTA_WITH_SEQUENTIAL_WRITES, &ota);
    if (err != ESP_OK) {
        goto out;
    }
    ota_begun = true;
    mbedtls_sha256_starts(&sha, 0);

    for (;;) {
        int n = esp_http_client_read(c, (char *)buf, CHUNK);
        if (n < 0) {
            err = ESP_FAIL;
            goto out;
        }
        if (n == 0) {
            if (esp_http_client_is_complete_data_received(c)) {
                break;
            }
            err = ESP_ERR_TIMEOUT;
            goto out;
        }
        total += (uint32_t)n;
        if (total > rel->size) {
            err = ESP_ERR_INVALID_SIZE;
            goto out;
        }
        mbedtls_sha256_update(&sha, buf, (size_t)n);
        err = esp_ota_write(ota, buf, (size_t)n);
        if (err != ESP_OK) {
            goto out;
        }
    }

    if (total != rel->size) {
        ESP_LOGE(TAG, "tamanho %lu != esperado %lu", (unsigned long)total, (unsigned long)rel->size);
        err = ESP_ERR_INVALID_SIZE;
        goto out;
    }
    uint8_t digest[32];
    char hex[65];
    mbedtls_sha256_finish(&sha, digest);
    to_hex(digest, sizeof(digest), hex);
    if (strcasecmp(hex, rel->sha256) != 0) {
        ESP_LOGE(TAG, "SHA-256 nao confere: %s", hex);
        err = ESP_ERR_INVALID_CRC;
        goto out;
    }

    err = esp_ota_end(ota); /* valida cabeçalho, segmentos e hash embutido */
    ota_begun = false;
    if (err == ESP_OK) {
        err = esp_ota_set_boot_partition(target);
    }

out:
    if (ota_begun) {
        esp_ota_abort(ota);
    }
    mbedtls_sha256_free(&sha);
    free(buf);
    esp_http_client_close(c);
    esp_http_client_cleanup(c);
    return err;
}

/* Quantas vezes a mesma versão pode ser instalada e voltar no rollback antes de
 * ser recusada. Mais de uma porque um roteador desligado logo após o OTA também
 * causa rollback. Sem limite, uma versão ruim seria baixada para sempre. */
#define MAX_ATTEMPTS 3

typedef struct {
    char    version[32];
    uint8_t count;
} attempts_t;

static uint8_t attempts_of(const char *version)
{
    attempts_t a = {0};
    size_t len = sizeof(a);
    nvs_handle_t h;
    if (nvs_open("ota", NVS_READONLY, &h) != ESP_OK) {
        return 0;
    }
    esp_err_t err = nvs_get_blob(h, "attempts", &a, &len);
    nvs_close(h);
    a.version[sizeof(a.version) - 1] = '\0';
    return err == ESP_OK && len == sizeof(a) && strcmp(a.version, version) == 0 ? a.count : 0;
}

/* Conta a instalação antes de reiniciar: se a imagem travar, não há outra chance. */
static void count_attempt(const char *version)
{
    attempts_t a = {.count = (uint8_t)(attempts_of(version) + 1)};
    strlcpy(a.version, version, sizeof(a.version));
    nvs_handle_t h;
    if (nvs_open("ota", NVS_READWRITE, &h) == ESP_OK) {
        if (nvs_set_blob(h, "attempts", &a, sizeof(a)) == ESP_OK) {
            nvs_commit(h);
        }
        nvs_close(h);
    }
}

ota_result_t ota_check_and_update(const ota_params_t *p)
{
    release_t rel = {0};
    bool available = false;
    if (fetch_latest(p, &rel, &available) != ESP_OK) {
        return OTA_RESULT_ERROR;
    }
    if (!available) {
        ESP_LOGI(TAG, "nenhuma versao publicada");
        return OTA_RESULT_UP_TO_DATE;
    }
    int cmp = 0;
    if (semver_compare(rel.version, p->current_version, &cmp) != 0) {
        ESP_LOGE(TAG, "versao invalida: %s", rel.version);
        return OTA_RESULT_ERROR;
    }
    if (cmp <= 0) {
        ESP_LOGI(TAG, "atualizado (%s; disponivel %s)", p->current_version, rel.version);
        return OTA_RESULT_UP_TO_DATE;
    }
    if (attempts_of(rel.version) >= MAX_ATTEMPTS) {
        ESP_LOGW(TAG, "versao %s falhou %d vezes neste aparelho; recusada", rel.version, MAX_ATTEMPTS);
        return OTA_RESULT_UP_TO_DATE;
    }
    ESP_LOGI(TAG, "atualizando %s -> %s (%lu bytes)", p->current_version, rel.version,
             (unsigned long)rel.size);
    esp_err_t err = download_and_flash(&rel);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "falha no OTA: %s", esp_err_to_name(err));
        return OTA_RESULT_ERROR;
    }
    count_attempt(rel.version);
    ESP_LOGI(TAG, "imagem %s gravada; reinicie para aplicar", rel.version);
    return OTA_RESULT_UPDATED;
}

/* ------------------------------ rollback -------------------------------- */

static void rollback_cb(void *arg)
{
    (void)arg;
    ESP_LOGE(TAG, "imagem nova nao confirmou saude a tempo: rollback");
    esp_ota_mark_app_invalid_rollback_and_reboot();
}

void ota_boot_check(uint32_t timeout_s)
{
    esp_ota_img_states_t state;
    const esp_partition_t *running = esp_ota_get_running_partition();
    if (esp_ota_get_state_partition(running, &state) != ESP_OK || state != ESP_OTA_IMG_PENDING_VERIFY) {
        s_pending = false;
        return;
    }
    s_pending = true;
    ESP_LOGW(TAG, "imagem nova pendente de verificacao (prazo %lu s)", (unsigned long)timeout_s);
    const esp_timer_create_args_t args = {.callback = rollback_cb, .name = "ota_rb"};
    if (esp_timer_create(&args, &s_rollback_timer) == ESP_OK) {
        esp_timer_start_once(s_rollback_timer, (uint64_t)timeout_s * 1000000u);
    }
}

bool ota_is_pending_verify(void)
{
    return s_pending;
}

void ota_mark_healthy(void)
{
    if (!s_pending) {
        return;
    }
    if (s_rollback_timer) {
        esp_timer_stop(s_rollback_timer);
    }
    esp_ota_mark_app_valid_cancel_rollback();
    s_pending = false;
    ESP_LOGI(TAG, "imagem confirmada");
}
