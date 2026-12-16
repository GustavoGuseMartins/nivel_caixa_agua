/*
 * OTA via HTTPS com verificação de SHA-256 e rollback automático.
 *
 * Fluxo:
 *  1. GET {api_base}/v1/device-api/firmware/latest?channel=... (Basic auth)
 *  2. Se a versão for maior que a atual: baixa o .bin, calcula SHA-256 durante
 *     o download e grava na partição OTA livre.
 *  3. Confere tamanho e SHA-256; esp_ota_end() valida a imagem; marca boot.
 *  4. Após o reboot a imagem fica "pendente de verificação": só é confirmada
 *     quando conectar ao broker (ota_mark_healthy). Se não confirmar dentro do
 *     prazo, volta para a imagem anterior.
 */
#ifndef OTA_H
#define OTA_H

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    OTA_RESULT_UP_TO_DATE = 0,
    OTA_RESULT_UPDATED,  /**< Nova imagem gravada; reiniciar para aplicar. */
    OTA_RESULT_ERROR,
} ota_result_t;

typedef struct {
    const char *api_base;
    const char *device_id;
    const char *device_secret;
    const char *current_version;
    bool        beta_channel;
} ota_params_t;

/** Bloqueante (pode levar minutos). Rodar numa task própria. */
ota_result_t ota_check_and_update(const ota_params_t *p);

/**
 * Chamar no boot. Se a imagem atual estiver pendente de verificação, arma um
 * timer: sem ota_mark_healthy() em `timeout_s`, faz rollback e reinicia.
 */
void ota_boot_check(uint32_t timeout_s);
bool ota_is_pending_verify(void);
void ota_mark_healthy(void);

#ifdef __cplusplus
}
#endif

#endif /* OTA_H */
