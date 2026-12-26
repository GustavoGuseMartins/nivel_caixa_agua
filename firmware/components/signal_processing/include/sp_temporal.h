/*
 * Suavização temporal entre rajadas: EMA e Filtro de Kalman 1D.
 *
 * Ambos têm "reinício por salto": se a medição se afastar da estimativa mais
 * que `jump_mm` em `jump_confirm` atualizações seguidas, e elas concordarem
 * entre si (cada uma a até `jump_mm` da anterior), a estimativa é reiniciada
 * na medição. Isso evita atraso longo quando a caixa enche ou esvazia rápido,
 * sem reagir a um único pico nem a dois ecos falsos diferentes.
 *
 * O Kalman também reinicia quando passa mais de `max_gap_s` sem aceitar uma
 * medição (sensor em falha, ou nível mudando rápido demais para confirmar o
 * salto): a estimativa antiga já não diz nada sobre o nível atual.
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
    float   jump_z;       /**< Última medição do salto em confirmação. */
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
    float   max_gap_s;    /**< Reinicia após este tempo sem medição aceita; 0 desativa. */
    /* estado */
    float   x;            /**< Estimativa (mm). */
    float   p;            /**< Variância da estimativa (mm^2). */
    bool    initialized;
    uint8_t jump_count;
    float   jump_z;       /**< Última medição do salto em confirmação. */
    float   stale_s;      /**< Tempo desde a última medição aceita. */
} sp_kalman1d_t;

void sp_kalman1d_init(sp_kalman1d_t *f, float q_mm2_per_s, float r_min_mm2,
                      float jump_mm, uint8_t jump_confirm, float max_gap_s);

/**
 * @param z      Medição (mm), normalmente `sp_burst_result_t.distance_mm`.
 * @param r_mm2  Variância da medição; use stddev^2 / used da rajada (piso r_min).
 * @param dt_s   Tempo desde a última chamada, em segundos (inclui as falhas do
 *               sensor no intervalo, quando não há chamada).
 */
float sp_kalman1d_update(sp_kalman1d_t *f, float z, float r_mm2, float dt_s);
void  sp_kalman1d_reset(sp_kalman1d_t *f);

#ifdef __cplusplus
}
#endif

#endif /* SP_TEMPORAL_H */
