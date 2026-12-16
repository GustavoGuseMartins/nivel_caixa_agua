#include "claim.h"

#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "cJSON.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"

static const char *TAG = "claim";

#define RESP_MAX 1024

esp_err_t claim_device(const char *api_base, const char *device_id, const char *claim_token,
                       const char *fw_version, cloud_creds_t *out)
{
    char url[192];
    snprintf(url, sizeof(url), "%s/v1/device-api/claim", api_base);

    cJSON *req = cJSON_CreateObject();
    cJSON_AddStringToObject(req, "device_id", device_id);
    cJSON_AddStringToObject(req, "claim_token", claim_token);
    cJSON_AddStringToObject(req, "fw_version", fw_version);
    char *body = cJSON_PrintUnformatted(req);
    cJSON_Delete(req);
    if (!body) {
        return ESP_ERR_NO_MEM;
    }

    const esp_http_client_config_t cfg = {
        .url = url,
        .method = HTTP_METHOD_POST,
        .crt_bundle_attach = esp_crt_bundle_attach,
        .timeout_ms = 15000,
    };
    esp_http_client_handle_t c = esp_http_client_init(&cfg);
    if (!c) {
        free(body);
        return ESP_FAIL;
    }
    esp_http_client_set_header(c, "Content-Type", "application/json");

    esp_err_t ret = ESP_FAIL;
    char *resp = calloc(1, RESP_MAX + 1);
    int len = (int)strlen(body);
    if (resp && esp_http_client_open(c, len) == ESP_OK) {
        if (esp_http_client_write(c, body, len) == len) {
            esp_http_client_fetch_headers(c);
            int status = esp_http_client_get_status_code(c);
            int n = esp_http_client_read_response(c, resp, RESP_MAX);
            if (n < 0) {
                n = 0;
            }
            resp[n] = '\0';
            if (status == 200) {
                cJSON *j = cJSON_Parse(resp);
                const cJSON *secret = cJSON_GetObjectItemCaseSensitive(j, "device_secret");
                const cJSON *uri = cJSON_GetObjectItemCaseSensitive(j, "mqtt_uri");
                if (cJSON_IsString(secret) && cJSON_IsString(uri) &&
                    strlen(secret->valuestring) < sizeof(out->device_secret) &&
                    strlen(uri->valuestring) < sizeof(out->mqtt_uri)) {
                    memset(out, 0, sizeof(*out));
                    strlcpy(out->device_secret, secret->valuestring, sizeof(out->device_secret));
                    strlcpy(out->mqtt_uri, uri->valuestring, sizeof(out->mqtt_uri));
                    strlcpy(out->api_base, api_base, sizeof(out->api_base));
                    ret = ESP_OK;
                } else {
                    ESP_LOGE(TAG, "resposta sem device_secret/mqtt_uri");
                    ret = ESP_ERR_INVALID_RESPONSE;
                }
                cJSON_Delete(j);
            } else {
                ESP_LOGE(TAG, "claim recusado: HTTP %d", status);
                ret = (status >= 400 && status < 500) ? ESP_ERR_INVALID_RESPONSE : ESP_FAIL;
            }
        }
    } else {
        ESP_LOGE(TAG, "falha ao conectar em %s", url);
    }

    esp_http_client_close(c);
    esp_http_client_cleanup(c);
    free(resp);
    free(body);
    return ret;
}
