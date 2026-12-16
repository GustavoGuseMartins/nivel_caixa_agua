/*
 * Serialização da telemetria conforme contracts/telemetry.schema.json.
 *
 * Regras garantidas aqui (e testadas em host):
 *  - sensor_status != OK  => distance_mm, level_pct e stddev_mm = null
 *  - timestamp <= 0       => null (relógio ainda não sincronizado)
 *  - números não finitos  => null
 */
#ifndef TELEMETRY_H
#define TELEMETRY_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    TELEM_EVT_PERIODIC = 0,
    TELEM_EVT_CRITICAL,
    TELEM_EVT_BOOT,
    TELEM_EVT_SHUTDOWN,
} telem_event_t;

typedef struct {
    char               device_id[24];
    int64_t            timestamp;     /**< epoch s; <= 0 vira null */
    float              distance_mm;
    float              level_pct;
    int                rssi;
    sp_sensor_status_t sensor_status;
    char               fw_version[32];

    telem_event_t      event;
    uint32_t           critical_flags; /**< sp_event_flags_t */
    uint32_t           seq;
    uint32_t           boot_count;
    char               reset_reason[16];
    uint32_t           uptime_s;
    uint32_t           free_heap;
    uint32_t           min_free_heap;
    uint8_t            valid_samples;
    float              stddev_mm;
    bool               chip_temp_valid;
    float              chip_temp_c;   /**< omitido se chip_temp_valid == false */
} telemetry_t;

/** Escreve o JSON em `buf`. Devolve o tamanho (sem o '\0') ou -1 se não couber. */
int telemetry_to_json(const telemetry_t *t, char *buf, size_t len);

const char *telem_event_str(telem_event_t e);

#ifdef __cplusplus
}
#endif

#endif /* TELEMETRY_H */
