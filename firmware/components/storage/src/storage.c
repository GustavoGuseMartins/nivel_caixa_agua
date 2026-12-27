#include "storage.h"

#include <stdio.h>
#include <string.h>

#include "bootloader_random.h"
#include "esp_log.h"
#include "esp_random.h"
#include "nvs.h"
#include "nvs_flash.h"

static const char *TAG = "storage";

#define NS_APP    "app"
#define NS_CREDS  "creds"
#define NS_PROV   "prov"
#define NS_FCTRY  "fctry"
#define PART_FCTRY "fctry"

/* Incrementar quando o layout de dev_config_t mudar. */
#define CONFIG_BLOB_VERSION 1u

typedef struct {
    uint32_t     version;
    uint32_t     size;
    dev_config_t cfg;
} config_blob_t;

esp_err_t storage_init(void)
{
    esp_err_t err = nvs_flash_init();
    if (err == ESP_ERR_NVS_NO_FREE_PAGES || err == ESP_ERR_NVS_NEW_VERSION_FOUND) {
        ESP_LOGW(TAG, "NVS corrompida ou de versao nova, apagando");
        ESP_ERROR_CHECK(nvs_flash_erase());
        err = nvs_flash_init();
    }
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_flash_init_partition(PART_FCTRY);
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "particao fctry indisponivel: %s", esp_err_to_name(err));
    }
    return ESP_OK;
}

uint32_t storage_boot_count_increment(void)
{
    nvs_handle_t h;
    uint32_t count = 0;
    if (nvs_open(NS_APP, NVS_READWRITE, &h) == ESP_OK) {
        nvs_get_u32(h, "boot_count", &count);
        count++;
        nvs_set_u32(h, "boot_count", count);
        nvs_commit(h);
        nvs_close(h);
    }
    return count;
}

void storage_load_config(dev_config_t *cfg)
{
    dev_config_default(cfg);
    nvs_handle_t h;
    if (nvs_open(NS_APP, NVS_READONLY, &h) != ESP_OK) {
        return;
    }
    config_blob_t blob;
    size_t len = sizeof(blob);
    esp_err_t err = nvs_get_blob(h, "config", &blob, &len);
    nvs_close(h);
    if (err != ESP_OK) {
        return;
    }
    if (len != sizeof(blob) || blob.version != CONFIG_BLOB_VERSION || blob.size != sizeof(dev_config_t)) {
        ESP_LOGW(TAG, "config salva com layout antigo, usando padroes");
        return;
    }
    if (dev_config_validate(&blob.cfg) != DEV_CFG_OK) {
        ESP_LOGW(TAG, "config salva invalida, usando padroes");
        return;
    }
    *cfg = blob.cfg;
}

esp_err_t storage_save_config(const dev_config_t *cfg)
{
    config_blob_t blob = {.version = CONFIG_BLOB_VERSION, .size = sizeof(dev_config_t), .cfg = *cfg};
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_APP, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_blob(h, "config", &blob, sizeof(blob));
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

static esp_err_t get_str(nvs_handle_t h, const char *key, char *buf, size_t len)
{
    size_t l = len;
    return nvs_get_str(h, key, buf, &l);
}

esp_err_t storage_load_creds(cloud_creds_t *c)
{
    memset(c, 0, sizeof(*c));
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_CREDS, NVS_READONLY, &h);
    if (err != ESP_OK) {
        return ESP_ERR_NOT_FOUND;
    }
    err = get_str(h, "secret", c->device_secret, sizeof(c->device_secret));
    if (err == ESP_OK) {
        err = get_str(h, "mqtt_uri", c->mqtt_uri, sizeof(c->mqtt_uri));
    }
    if (err == ESP_OK) {
        err = get_str(h, "api_base", c->api_base, sizeof(c->api_base));
    }
    nvs_close(h);
    return err == ESP_OK ? ESP_OK : ESP_ERR_NOT_FOUND;
}

esp_err_t storage_save_creds(const cloud_creds_t *c)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_CREDS, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_str(h, "secret", c->device_secret);
    if (err == ESP_OK) {
        err = nvs_set_str(h, "mqtt_uri", c->mqtt_uri);
    }
    if (err == ESP_OK) {
        err = nvs_set_str(h, "api_base", c->api_base);
    }
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

bool storage_has_creds(void)
{
    cloud_creds_t c;
    return storage_load_creds(&c) == ESP_OK;
}

boot_mode_t storage_get_boot_mode(void)
{
    nvs_handle_t h;
    uint8_t mode = BOOT_MODE_NORMAL;
    if (nvs_open(NS_APP, NVS_READONLY, &h) == ESP_OK) {
        nvs_get_u8(h, "boot_mode", &mode);
        nvs_close(h);
    }
    return (mode == BOOT_MODE_PROVISIONING || mode == BOOT_MODE_RECOVERY) ? (boot_mode_t)mode : BOOT_MODE_NORMAL;
}

esp_err_t storage_set_boot_mode(boot_mode_t mode)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_APP, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_u8(h, "boot_mode", (uint8_t)mode);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

static esp_err_t ensure_pop(nvs_handle_t h)
{
    size_t l = 0;
    esp_err_t err = nvs_get_str(h, "pop", NULL, &l);
    if (err != ESP_ERR_NVS_NOT_FOUND) {
        return err;
    }
    /* Sem caracteres ambíguos (0/O, 1/l/I) para facilitar a digitação. */
    static const char alphabet[] = "23456789abcdefghjkmnpqrstuvwxyz";
    char pop[9];
    for (int i = 0; i < 8; i++) {
        pop[i] = alphabet[esp_random() % (sizeof(alphabet) - 1)];
    }
    pop[8] = '\0';
    err = nvs_set_str(h, "pop", pop);
    if (err == ESP_OK) {
        ESP_LOGW(TAG, "PoP de fabrica ausente; gerado para desenvolvimento: %s", pop);
    }
    return err;
}

static esp_err_t ensure_claim_key(nvs_handle_t h, const char *device_id)
{
    size_t l = 0;
    esp_err_t err = nvs_get_blob(h, "claim_key", NULL, &l);
    if (err != ESP_ERR_NVS_NOT_FOUND) {
        return err;
    }
    uint8_t key[STORAGE_CLAIM_KEY_LEN];
    esp_fill_random(key, sizeof(key));
    err = nvs_set_blob(h, "claim_key", key, sizeof(key));
    if (err == ESP_OK) {
        char hex[2 * sizeof(key) + 1];
        for (size_t i = 0; i < sizeof(key); i++) {
            snprintf(hex + 2 * i, 3, "%02x", key[i]);
        }
        ESP_LOGW(TAG, "claim_key de fabrica ausente; gerada para desenvolvimento. Registre no servidor:");
        ESP_LOGW(TAG, "  npm run device:register -- %s --key %s", device_id, hex);
    }
    return err;
}

esp_err_t storage_ensure_factory(const char *device_id)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open_from_partition(PART_FCTRY, NS_FCTRY, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    bootloader_random_enable();
    err = ensure_pop(h);
    if (err == ESP_OK) {
        err = ensure_claim_key(h, device_id);
    }
    bootloader_random_disable();
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

esp_err_t storage_get_pop(char *buf, size_t len)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open_from_partition(PART_FCTRY, NS_FCTRY, NVS_READONLY, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = get_str(h, "pop", buf, len);
    nvs_close(h);
    return err;
}

esp_err_t storage_get_claim_key(uint8_t key[STORAGE_CLAIM_KEY_LEN])
{
    nvs_handle_t h;
    esp_err_t err = nvs_open_from_partition(PART_FCTRY, NS_FCTRY, NVS_READONLY, &h);
    if (err != ESP_OK) {
        return err;
    }
    size_t l = STORAGE_CLAIM_KEY_LEN;
    err = nvs_get_blob(h, "claim_key", key, &l);
    nvs_close(h);
    return err == ESP_OK && l != STORAGE_CLAIM_KEY_LEN ? ESP_ERR_INVALID_SIZE : err;
}

esp_err_t storage_prov_get_blob(const char *key, void *buf, size_t *len)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_PROV, NVS_READONLY, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_get_blob(h, key, buf, len);
    nvs_close(h);
    return err;
}

esp_err_t storage_prov_set_blob(const char *key, const void *buf, size_t len)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_PROV, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_set_blob(h, key, buf, len);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

esp_err_t storage_prov_erase(const char *key)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(NS_PROV, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err;
    }
    err = nvs_erase_key(h, key);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    } else if (err == ESP_ERR_NVS_NOT_FOUND) {
        err = ESP_OK;
    }
    nvs_close(h);
    return err;
}

static esp_err_t erase_ns(const char *ns)
{
    nvs_handle_t h;
    esp_err_t err = nvs_open(ns, NVS_READWRITE, &h);
    if (err != ESP_OK) {
        return err == ESP_ERR_NVS_NOT_FOUND ? ESP_OK : err;
    }
    err = nvs_erase_all(h);
    if (err == ESP_OK) {
        err = nvs_commit(h);
    }
    nvs_close(h);
    return err;
}

esp_err_t storage_factory_reset(void)
{
    esp_err_t err = erase_ns(NS_CREDS);
    esp_err_t err2 = erase_ns(NS_APP);
    return err != ESP_OK ? err : err2;
}
