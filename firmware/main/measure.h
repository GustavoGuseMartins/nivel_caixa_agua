/*
 * Ciclo de medição: rajada do A02YYUW -> pipeline de sinal -> nível/volume
 * -> eventos locais. Seguro para uso de várias tasks.
 */
#ifndef MEASURE_H
#define MEASURE_H

#include <stdbool.h>
#include <stdint.h>

#include "a02yyuw.h"
#include "dev_config.h"
#include "sp_burst.h"

typedef struct {
    /** Estado final: o da rajada ou, com a calibração, OUT_OF_RANGE se não há nível. */
    sp_sensor_status_t    status;
    /** Rajada sozinha, sem calibração (é o que o pareamento usa para calibrar). */
    sp_burst_result_t     burst;
    a02yyuw_burst_stats_t link;
    float                 filtered_mm; /**< Filtrada; se além do fundo, a da rajada. */
    float                 level_pct;
    bool                  level_valid;
    float                 volume_l;
    bool                  volume_valid;
    uint32_t              events;   /* sp_event_flags_t */
    int64_t               t_us;     /* esp_timer_get_time() da medição */
} measurement_t;

esp_err_t measure_init(void);
void      measure_apply_config(const dev_config_t *cfg);
/** Executa uma rajada completa (alguns segundos). */
void      measure_run(measurement_t *out);
/** Cópia da última medição; false se ainda não houve nenhuma. */
bool      measure_last(measurement_t *out);

#endif /* MEASURE_H */
