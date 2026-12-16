#include "coredump_upload.h"

#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_core_dump.h"
#include "esp_crt_bundle.h"
#include "esp_flash.h"
#include "esp_http_client.h"
#include "esp_log.h"

static const char *TAG = "coredump";

#define CHUNK 2048

bool coredump_pending(void)
{
    esp_err_t err = esp_core_dump_image_check();
    if (err == ESP_OK) {
        return true;
    }
    if (err != ESP_ERR_NOT_FOUND && err != ESP_ERR_INVALID_SIZE) {
        /* Checksum ou cabeçalho inválido: não adianta enviar. */
        ESP_LOGW(TAG, "coredump invalido (%s), apagando", esp_err_to_name(err));
        esp_core_dump_image_erase();
    }
    return false;
}

static void hex32(cJSON *o, const char *key, uint32_t v)
{
    char s[11];
    snprintf(s, sizeof(s), "0x%08" PRIx32, v);
    cJSON_AddStringToObject(o, key, s);
}

/* Resumo em JSON plano (cabe num cabeçalho HTTP; o pilha bruta vai no corpo). */
static char *build_summary(const char *fw_version)
{
    esp_core_dump_summary_t *sum = calloc(1, sizeof(*sum));
    cJSON *o = cJSON_CreateObject();
    if (!o) {
        free(sum);
        return NULL;
    }
    cJSON_AddStringToObject(o, "fw_version", fw_version);
    if (sum && esp_core_dump_get_summary(sum) == ESP_OK) {
        sum->exc_task[sizeof(sum->exc_task) - 1] = '\0';
        cJSON_AddStringToObject(o, "exc_task", sum->exc_task);
        hex32(o, "exc_pc", sum->exc_pc);
        cJSON_AddStringToObject(o, "app_elf_sha256", (const char *)sum->app_elf_sha256);
        cJSON_AddNumberToObject(o, "mcause", sum->ex_info.mcause);
        hex32(o, "mtval", sum->ex_info.mtval);
        hex32(o, "ra", sum->ex_info.ra);
        hex32(o, "sp", sum->ex_info.sp);
    }
    free(sum);
    char reason[128] = {0};
    if (esp_core_dump_get_panic_reason(reason, sizeof(reason)) == ESP_OK) {
        /* Cabeçalho HTTP: só ASCII imprimível. */
        for (char *p = reason; *p; p++) {
            if ((unsigned char)*p < 0x20 || (unsigned char)*p > 0x7e) {
                *p = ' ';
            }
        }
        cJSON_AddStringToObject(o, "panic_reason", reason);
    }
    char *s = cJSON_PrintUnformatted(o);
    cJSON_Delete(o);
    return s;
}

esp_err_t coredump_upload(const char *api_base, const char *device_id, const char *device_secret,
                          const char *fw_version)
{
    size_t addr = 0, size = 0;
    if (esp_core_dump_image_get(&addr, &size) != ESP_OK || size == 0) {
        return ESP_OK; /* nada a enviar */
    }

    char url[192];
    snprintf(url, sizeof(url), "%s/v1/device-api/coredump", api_base);
    const esp_http_client_config_t cfg = {
        .url = url,
        .method = HTTP_METHOD_POST,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .username = device_id,
        .password = device_secret,
        .auth_type = HTTP_AUTH_TYPE_BASIC,
        .timeout_ms = 20000,
    };
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    uint8_t *buf = malloc(CHUNK);
    char *summary = build_summary(fw_version);
    if (!c || !buf) {
        if (c) {
            esp_http_client_cleanup(c);
        }
        free(buf);
        free(summary);
        return ESP_ERR_NO_MEM;
    }
    esp_http_client_set_header(c, "Content-Type", "application/octet-stream");
    esp_http_client_set_header(c, "X-Fw-Version", fw_version);
    if (summary) {
        esp_http_client_set_header(c, "X-Crash-Summary", summary);
    }

    esp_err_t ret = esp_http_client_open(c, (int)size);
    for (size_t off = 0; ret == ESP_OK && off < size; off += CHUNK) {
        size_t n = size - off < CHUNK ? size - off : CHUNK;
        ret = esp_flash_read(NULL, buf, (uint32_t)(addr + off), (uint32_t)n);
        if (ret == ESP_OK && esp_http_client_write(c, (const char *)buf, (int)n) != (int)n) {
            ret = ESP_FAIL;
        }
    }
    int status = 0;
    if (ret == ESP_OK) {
        esp_http_client_fetch_headers(c);
        status = esp_http_client_get_status_code(c);
    }
    esp_http_client_close(c);
    esp_http_client_cleanup(c);
    free(buf);
    free(summary);

    if (ret != ESP_OK) {
        ESP_LOGW(TAG, "envio falhou (%s); tenta no proximo boot", esp_err_to_name(ret));
        return ret;
    }
    if (status == 201 || status == 200) {
        ESP_LOGI(TAG, "coredump enviado (%u bytes)", (unsigned)size);
    } else if (status == 400 || status == 413) {
        /* Recusa definitiva: tentar de novo não muda nada. */
        ESP_LOGW(TAG, "servidor recusou o coredump (HTTP %d); descartando", status);
    } else {
        ESP_LOGW(TAG, "HTTP %d; tenta no proximo boot", status);
        return ESP_FAIL;
    }
    esp_core_dump_image_erase();
    return ESP_OK;
}
