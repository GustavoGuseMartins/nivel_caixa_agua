/*
 * Provisionamento via BLE (docs/ble_protocol.md).
 *
 * Usa o wifi_provisioning do ESP-IDF com Security 2 (SRP6a + PoP) e
 * endpoints customizados: dev-info, calib, claim, status e wifi-reset.
 */
#ifndef PROVISIONING_H
#define PROVISIONING_H

#include <stdbool.h>
#include <stdint.h>

#include "esp_err.h"
#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Leitura ao vivo para o assistente de calibração. */
typedef struct {
    bool               valid;
    sp_sensor_status_t status;
    float              distance_mm;
    float              stddev_mm;
    uint32_t           age_ms;
} prov_live_t;

typedef struct {
    const char *device_id;
    const char *fw_version;
    const char *default_api_base;
    /** Última medição (pode ser NULL). Chamado na task do BLE: deve ser rápido. */
    void (*get_live)(prov_live_t *out, void *ctx);
    /** Calibração recebida e validada; a aplicação persiste. */
    esp_err_t (*on_calibration)(uint16_t d_empty_mm, uint16_t d_full_mm, void *ctx);
    void       *ctx;
    /** Tempo sem uso até desistir; 0 = sem prazo (aparelho nunca configurado). */
    uint32_t    timeout_s;
    /**
     * Modo de recuperação: só o Wi-Fi pode mudar. Os endpoints calib e claim
     * não existem; restam os padrões (prov-scan, prov-config), dev-info, status e
     * wifi-reset.
     */
    bool        recovery;
} prov_config_t;

/**
 * Bloqueia até o onboarding terminar (CLOUD_BOUND) ou o prazo expirar.
 * Sem sucesso, a rede Wi-Fi anterior volta no próximo boot.
 * @return ESP_OK: concluído (reiniciar em modo normal);
 *         ESP_ERR_TIMEOUT: prazo expirou sem concluir.
 */
esp_err_t prov_run(const prov_config_t *cfg);

#ifdef __cplusplus
}
#endif

#endif /* PROVISIONING_H */
