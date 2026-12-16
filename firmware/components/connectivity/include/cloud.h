/*
 * Cliente MQTT sobre TLS (ver docs/mqtt_topics.md).
 *
 *  - Last Will retido em .../status: {"state":"offline"}
 *  - Ao conectar: publica {"state":"online",...}, assina .../config e .../cmd
 *  - Reconexão manual com backoff exponencial + jitter
 *
 * Os callbacks rodam na task do MQTT: devem só copiar os dados e postar
 * para a task da aplicação.
 */
#ifndef CLOUD_H
#define CLOUD_H

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    void (*on_connected)(void *ctx);
    void (*on_config)(const char *data, int len, void *ctx);
    void (*on_cmd)(const char *data, int len, void *ctx);
    void *ctx;
} cloud_handlers_t;

esp_err_t cloud_start(const char *uri, const char *device_id, const char *secret,
                      const char *fw_version, const cloud_handlers_t *handlers);
bool      cloud_is_connected(void);

/** Publica em v1/devices/{id}/{subtopic}. */
esp_err_t cloud_publish(const char *subtopic, const char *payload, int qos, bool retain);

/** Publica status "shutdown" (retido) e espera o envio por até timeout_ms. */
esp_err_t cloud_publish_shutdown(uint32_t timeout_ms);

void      cloud_stop(void);

#ifdef __cplusplus
}
#endif

#endif /* CLOUD_H */
