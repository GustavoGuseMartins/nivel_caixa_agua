/*
 * Persistência em NVS.
 *
 * Partições/namespaces:
 *  - nvs  / "app"   : config do dispositivo, modo de boot, contador de boots
 *  - nvs  / "creds" : credenciais da nuvem (device_secret, URIs)
 *  - nvs  / (Wi-Fi) : credenciais Wi-Fi, gerenciadas pelo próprio esp_wifi
 *  - fctry/ "fctry" : dados de fábrica (PoP do BLE). Sobrevive ao reset de fábrica.
 */
#ifndef STORAGE_H
#define STORAGE_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "dev_config.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    char device_secret[72];
    char mqtt_uri[128];
    char api_base[128];
} cloud_creds_t;

typedef enum {
    BOOT_MODE_NORMAL = 0,
    BOOT_MODE_PROVISIONING = 1,
    BOOT_MODE_RECOVERY = 2, /**< BLE só para trocar o Wi-Fi (aparelho já configurado). */
} boot_mode_t;

esp_err_t   storage_init(void);

uint32_t    storage_boot_count_increment(void);

/** Carrega a config salva; se não houver (ou for inválida), devolve os padrões. */
void        storage_load_config(dev_config_t *cfg);
esp_err_t   storage_save_config(const dev_config_t *cfg);

/** ESP_ERR_NOT_FOUND se o aparelho ainda não foi vinculado. */
esp_err_t   storage_load_creds(cloud_creds_t *creds);
esp_err_t   storage_save_creds(const cloud_creds_t *creds);
bool        storage_has_creds(void);

boot_mode_t storage_get_boot_mode(void);
esp_err_t   storage_set_boot_mode(boot_mode_t mode);

/**
 * PoP (senha do BLE) da partição de fábrica. Se não existir (placa de
 * desenvolvimento), gera um aleatório de 8 caracteres, grava e avisa no log.
 */
esp_err_t   storage_get_pop(char *buf, size_t len);

/** Blob genérico no namespace "prov" (cache do salt/verifier do SRP). */
esp_err_t   storage_prov_get_blob(const char *key, void *buf, size_t *len);
esp_err_t   storage_prov_set_blob(const char *key, const void *buf, size_t len);

/** Apaga config, credenciais da nuvem e modo de boot (não toca no Wi-Fi nem em "fctry"). */
esp_err_t   storage_factory_reset(void);

#ifdef __cplusplus
}
#endif

#endif /* STORAGE_H */
