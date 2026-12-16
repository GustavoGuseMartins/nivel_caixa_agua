/*
 * Wi-Fi (estação) com reconexão por backoff exponencial + SNTP.
 */
#ifndef NET_H
#define NET_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/**
 * Inicializa netif, loop de eventos e Wi-Fi.
 * @param manage_reconnect false no modo de provisionamento (o gerenciador de
 *        provisionamento cuida da conexão).
 */
esp_err_t net_init(bool manage_reconnect);

/** true se há SSID gravado em NVS. */
bool      net_has_wifi_credentials(void);

/** Inicia a estação com as credenciais gravadas. */
esp_err_t net_start(void);

bool      net_is_connected(void);
bool      net_wait_connected(uint32_t timeout_ms);
/** Segundos desde a última vez que o Wi-Fi caiu (0 se conectado). */
uint32_t  net_disconnected_for_s(void);
int       net_rssi(void);
/** true se o relógio já foi sincronizado por SNTP. */
bool      net_time_valid(void);

/** "esp32c3_" + MAC da estação (12 hex). */
void      net_device_id(char *buf, size_t len);

/** Esquece as credenciais Wi-Fi (reset de fábrica). */
esp_err_t net_forget_wifi(void);

#ifdef __cplusplus
}
#endif

#endif /* NET_H */
