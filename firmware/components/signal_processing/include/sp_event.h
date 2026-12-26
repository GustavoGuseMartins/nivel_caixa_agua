/*
 * Detecção local de evento crítico (dispara envio imediato de telemetria).
 *
 *  - Nível baixo: cruzou `low_threshold_pct` para baixo. Rearma só quando o
 *    nível volta acima de `low_threshold_pct + hysteresis_pct`.
 *  - Queda brusca: o nível caiu `drop_threshold_pct` ou mais em relação ao
 *    máximo observado nos últimos `drop_window_s` segundos. O histórico guarda
 *    o máximo de cada fatia da janela, então cobre a janela inteira com
 *    qualquer intervalo de medição.
 *
 * A queda brusca vem DESATIVADA por padrão (drop_threshold_pct = 0) até a
 * validação em campo da deriva térmica do A02YYUW (ver docs/architecture.md).
 * A regra oficial de "queda anormal de nível" roda no backend; aqui é só um
 * gatilho para enviar mais cedo.
 *
 * Somente leituras com sensor_status == OK devem ser passadas para cá.
 */
#ifndef SP_EVENT_H
#define SP_EVENT_H

#include "sp_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define SP_EVENT_HISTORY 32

typedef enum {
    SP_EVT_NONE              = 0,
    SP_EVT_LOW_LEVEL         = 1u << 0, /**< Cruzou o limiar baixo. */
    SP_EVT_LOW_LEVEL_CLEARED = 1u << 1, /**< Voltou acima de limiar + histerese. */
    SP_EVT_RAPID_DROP        = 1u << 2, /**< Queda brusca na janela. */
} sp_event_flags_t;

typedef struct {
    float    low_threshold_pct;  /**< Ex.: 20. Valor <= 0 desativa. */
    float    hysteresis_pct;     /**< Ex.: 5. */
    float    drop_threshold_pct; /**< Ex.: 10. Valor <= 0 desativa. */
    uint32_t drop_window_s;      /**< Ex.: 1800. */
} sp_event_config_t;

void sp_event_config_default(sp_event_config_t *cfg);

typedef struct {
    bool     low_armed;
    bool     low_active;
    uint8_t  count;
    uint8_t  head;
    uint32_t slot_start_s;            /**< Início da fatia mais recente. */
    uint32_t t_s[SP_EVENT_HISTORY];
    float    level[SP_EVENT_HISTORY];
} sp_event_state_t;

void sp_event_init(sp_event_state_t *st);

/**
 * Avalia uma nova leitura.
 * @param t_s Tempo monotônico em segundos (não precisa ser epoch).
 * @return Combinação de sp_event_flags_t.
 */
uint32_t sp_event_update(sp_event_state_t *st, const sp_event_config_t *cfg,
                         uint32_t t_s, float level_pct);

#ifdef __cplusplus
}
#endif

#endif /* SP_EVENT_H */
