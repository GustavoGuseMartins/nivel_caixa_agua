/*
 * Decide quando transmitir telemetria.
 *
 * A medição local roda a cada `measure_interval_s`; esta função decide se a
 * leitura atual deve ser enviada:
 *
 *  1. Primeira leitura após o boot -> REPORT_FIRST (event "boot").
 *  2. Evento crítico local (nível baixo / normalizou / queda brusca)
 *     -> REPORT_CRITICAL, imediato.
 *  3. sensor_status mudou (ex.: OK -> SENSOR_TIMEOUT) -> REPORT_STATUS_CHANGE,
 *     respeitando `min_gap_s` para não inundar em caso de oscilação.
 *  4. Passou `report_interval_s` -> REPORT_PERIODIC, exceto quando a banda
 *     morta está ativa, o nível mudou menos que `deadband_pct` e ainda não
 *     passou `heartbeat_s`.
 */
#ifndef REPORT_SCHED_H
#define REPORT_SCHED_H

#include <stdbool.h>
#include <stdint.h>

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint32_t report_interval_s;
    uint32_t heartbeat_s;
    uint32_t min_gap_s;
    float    deadband_pct; /**< <= 0 desativa */
} report_cfg_t;

typedef struct {
    bool               has_last;
    uint32_t           last_t_s;
    float              last_level;
    bool               last_level_valid;
    sp_sensor_status_t last_status;
} report_state_t;

typedef enum {
    REPORT_NONE = 0,
    REPORT_FIRST,
    REPORT_CRITICAL,
    REPORT_STATUS_CHANGE,
    REPORT_PERIODIC,
} report_reason_t;

/** event_flags: combinação de sp_event_flags_t. level_pct ignorado se status != OK. */
report_reason_t report_decide(const report_cfg_t *cfg, const report_state_t *st, uint32_t now_s,
                              sp_sensor_status_t status, float level_pct, uint32_t event_flags);
void report_mark_sent(report_state_t *st, uint32_t now_s, sp_sensor_status_t status, float level_pct);

#ifdef __cplusplus
}
#endif

#endif /* REPORT_SCHED_H */
