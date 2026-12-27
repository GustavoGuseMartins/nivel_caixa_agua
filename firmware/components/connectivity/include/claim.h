/*
 * Vínculo do dispositivo à conta: troca o claim_token (recebido via BLE)
 * por credenciais permanentes. POST {api_base}/v1/device-api/claim
 */
#ifndef CLAIM_H
#define CLAIM_H

#include <stdint.h>

#include "esp_err.h"
#include "prov_fsm.h"
#include "storage.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Prova de posse: HMAC-SHA256(claim_key, "nivel-claim-v1\n" + device_id +
 * "\n" + claim_token), em 64 hex minúsculos. Só quem tem a chave de fábrica
 * deste aparelho consegue vinculá-lo.
 */
esp_err_t claim_proof(const uint8_t key[STORAGE_CLAIM_KEY_LEN], const char *device_id,
                      const char *claim_token, char out[65]);

/** CLAIM_OK preenche `out`; os demais resultados dizem o motivo da falha. */
claim_result_t claim_device(const char *api_base, const char *device_id, const char *claim_token,
                            const char *fw_version, cloud_creds_t *out);

#ifdef __cplusplus
}
#endif

#endif /* CLAIM_H */
