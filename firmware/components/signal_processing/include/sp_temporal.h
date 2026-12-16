/*
 * Suavização temporal entre rajadas: EMA e Filtro de Kalman 1D.
 *
 * Ambos têm "reinício por salto": se a medição se afastar da estimativa mais
 * que `jump_mm` em `jump_confirm` atualizações seguidas, a estimativa é
 * reiniciada na medição. Isso evita atraso longo quando a caixa enche ou
 * esvazia rápido, sem reagir a um único pico.
 *
 * O Kalman é o padrão recomendado porque aceita intervalo variável (dt) e
 * usa a variância da própria rajada como ruído de medição.
 */
#ifndef SP_TEMPORAL_H
#define SP_TEMPORAL_H

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

/* ---------------------------- EMA ---------------------------------------- */

typedef struct {
    float   alpha;        /**< 0 < alpha <= 1; maior = reage mais rápido. */
    float   jump_mm;      /**< 0 desativa o reinício por salto. */
    uint8_t jump_confirm; /**< Atualizações consecutivas para confirmar salto. */
    /* estado */
    float   value;
    bool    initialized;
    uint8_t jump_count;
} sp_ema_t;

void  sp_ema_init(sp_ema_t *f, float alpha, float jump_mm, uint8_t jump_confirm);
float sp_ema_update(sp_ema_t *f, float measurement);
void  sp_ema_reset(sp_ema_t *f);

/* ------------------------- Kalman 1D ------------------------------------- */

typedef struct {
    float   q;            /**< Ruído de processo (mm^2 por segundo). */
    float   r_min;        /**< Piso do ruído de medição (mm^2). */
    float   jump_mm;      /**< 0 desativa o reinício por salto. */
    uint8_t jump_confirm;
    /* estado */
    float   x;            /**< Estimativa (mm). */
    float   p;            /**< Variância da estimativa (mm^2). */
    bool    initialized;
    uint8_t jump_count;
} sp_kalman1d_t;

void sp_kalman1d_init(sp_kalman1d_t *f, float q_mm2_per_s, float r_min_mm2,
                      float jump_mm, uint8_t jump_confirm);

/**
 * @param z      Medição (mm), normalmente `sp_burst_result_t.distance_mm`.
 * @param r_mm2  Variância da medição; use stddev^2 / used da rajada (piso r_min).
 * @param dt_s   Tempo desde a última atualização, em segundos.
 */
float sp_kalman1d_update(sp_kalman1d_t *f, float z, float r_mm2, float dt_s);
void  sp_kalman1d_reset(sp_kalman1d_t *f);

#ifdef __cplusplus
}
#endif

#endif /* SP_TEMPORAL_H */
