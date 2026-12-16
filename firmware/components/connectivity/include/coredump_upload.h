/*
 * Envio do coredump para a nuvem.
 *
 * Depois de um crash, o ESP-IDF grava o coredump na partição "coredump".
 * No boot seguinte, já conectado, o firmware envia a partição bruta para
 * POST {api_base}/v1/device-api/coredump com um resumo (tarefa, PC, causa)
 * no cabeçalho X-Crash-Summary, e apaga a partição quando o servidor aceita.
 */
#ifndef COREDUMP_UPLOAD_H
#define COREDUMP_UPLOAD_H

#include <stdbool.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** true se há um coredump válido na flash. Um coredump corrompido é apagado aqui. */
bool coredump_pending(void);

/**
 * Bloqueante (TLS + até 64 KiB). Rodar numa task com ~8 KiB de pilha.
 * @return ESP_OK: enviado e apagado (ou descartado por recusa definitiva do
 *         servidor); outro valor: mantido para tentar no próximo boot.
 */
esp_err_t coredump_upload(const char *api_base, const char *device_id, const char *device_secret,
                          const char *fw_version);

#ifdef __cplusplus
}
#endif

#endif /* COREDUMP_UPLOAD_H */
