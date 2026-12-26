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

/**
 * O pareamento grava a rede nova por cima da anterior antes de saber se ela
 * funciona. Estas funções guardam a anterior numa cópia na NVS, que sobrevive a
 * uma queda de energia no meio da troca:
 *  - net_wifi_backup(): ao abrir o pareamento;
 *  - net_wifi_backup_discard(): a rede nova funcionou;
 *  - net_wifi_restore_backup(): no boot, antes de net_start(). Se ainda há
 *    cópia, a troca não terminou e a rede anterior volta.
 */
esp_err_t net_wifi_backup(void);
esp_err_t net_wifi_backup_discard(void);
esp_err_t net_wifi_restore_backup(void);

/** Esquece as credenciais Wi-Fi e a cópia (reset de fábrica). */
esp_err_t net_forget_wifi(void);

#ifdef __cplusplus
}
#endif

#endif /* NET_H */
