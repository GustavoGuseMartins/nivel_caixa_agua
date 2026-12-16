/*
 * Vínculo do dispositivo à conta: troca o claim_token (recebido via BLE)
 * por credenciais permanentes. POST {api_base}/v1/device-api/claim
 */
#ifndef CLAIM_H
#define CLAIM_H

#include "esp_err.h"
#include "storage.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * @return ESP_OK e `out` preenchido; ESP_ERR_INVALID_RESPONSE se o backend
 *         recusou (401/410); ESP_FAIL em erro de rede/TLS.
 */
esp_err_t claim_device(const char *api_base, const char *device_id, const char *claim_token,
                       const char *fw_version, cloud_creds_t *out);

#ifdef __cplusplus
}
#endif

#endif /* CLAIM_H */
