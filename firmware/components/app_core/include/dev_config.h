/*
 * Configuração do dispositivo (subconjunto de contracts/device_config.schema.json
 * que o firmware usa). Chega pelo tópico MQTT retido `config` e fica em NVS.
 */
#ifndef DEV_CONFIG_H
#define DEV_CONFIG_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "sp_level.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint32_t         config_version;
    sp_calibration_t cal;
    sp_geometry_t    geom;
    uint32_t         report_interval_s;
    uint32_t         measure_interval_s;
    uint32_t         heartbeat_interval_s;
    float            report_deadband_pct;
    float            low_level_threshold_pct;
    float            hysteresis_pct;
    float            rapid_drop_threshold_pct;
    uint32_t         rapid_drop_window_s;
    bool             ota_beta;
} dev_config_t;

/** Teto de limite + histerese: acima disso o alerta de nível baixo quase nunca rearma. */
#define DEV_CFG_MAX_REARM_PCT 95.0f

typedef enum {
    DEV_CFG_OK = 0,
    DEV_CFG_ERR_JSON,
    DEV_CFG_ERR_MISSING,
    DEV_CFG_ERR_RANGE,
    DEV_CFG_ERR_CALIBRATION,
    DEV_CFG_ERR_GEOMETRY,
} dev_config_err_t;

void             dev_config_default(dev_config_t *c);
dev_config_err_t dev_config_validate(const dev_config_t *c);

/**
 * Lê o JSON da config. Campos opcionais ausentes mantêm o valor de `base`.
 * `out` só é alterado se o resultado for DEV_CFG_OK. Campos que só o backend
 * usa (abnormal_drop, timezone) são ignorados.
 */
dev_config_err_t dev_config_from_json(const char *json, size_t len,
                                      const dev_config_t *base, dev_config_t *out);

const char *dev_config_err_str(dev_config_err_t e);

#ifdef __cplusplus
}
#endif

#endif /* DEV_CONFIG_H */
