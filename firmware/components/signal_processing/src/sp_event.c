#include "sp_event.h"

#include <string.h>

void sp_event_config_default(sp_event_config_t *cfg)
{
    if (!cfg) {
        return;
    }
    cfg->low_threshold_pct = 20.0f;
    cfg->hysteresis_pct = 5.0f;
    cfg->drop_threshold_pct = 0.0f; /* desativado até validação em campo */
    cfg->drop_window_s = 1800u;
}

void sp_event_init(sp_event_state_t *st)
{
    if (!st) {
        return;
    }
    memset(st, 0, sizeof(*st));
    st->low_armed = true;
}

static void history_clear(sp_event_state_t *st)
{
    st->count = 0;
    st->head = 0;
}

/* Junta leituras da mesma fatia, guardando só o máximo dela e o seu horário. */
static void history_push(sp_event_state_t *st, uint32_t window_s, uint32_t t_s, float level)
{
    /* Arredonda para cima: SP_EVENT_HISTORY fatias cobrem mais que a janela. */
    uint32_t slot_s = window_s / (SP_EVENT_HISTORY - 1u) + 1u;
    if (st->count > 0 && t_s - st->slot_start_s < slot_s) {
        uint8_t last = (uint8_t)((st->head + SP_EVENT_HISTORY - 1u) % SP_EVENT_HISTORY);
        if (level >= st->level[last]) {
            st->level[last] = level;
            st->t_s[last] = t_s;
        }
        return;
    }
    st->slot_start_s = t_s;
    st->t_s[st->head] = t_s;
    st->level[st->head] = level;
    st->head = (uint8_t)((st->head + 1u) % SP_EVENT_HISTORY);
    if (st->count < SP_EVENT_HISTORY) {
        st->count++;
    }
}

uint32_t sp_event_update(sp_event_state_t *st, const sp_event_config_t *cfg,
                         uint32_t t_s, float level_pct)
{
    if (!st || !cfg) {
        return SP_EVT_NONE;
    }
    uint32_t flags = SP_EVT_NONE;

    /* ---- Nível baixo com histerese ---- */
    if (cfg->low_threshold_pct > 0.0f) {
        if (st->low_armed && level_pct <= cfg->low_threshold_pct) {
            flags |= SP_EVT_LOW_LEVEL;
            st->low_armed = false;
            st->low_active = true;
        } else if (!st->low_armed &&
                   level_pct >= cfg->low_threshold_pct + cfg->hysteresis_pct) {
            st->low_armed = true;
            if (st->low_active) {
                flags |= SP_EVT_LOW_LEVEL_CLEARED;
            }
            st->low_active = false;
        }
    }

    /* ---- Queda brusca na janela ---- */
    if (cfg->drop_threshold_pct > 0.0f && cfg->drop_window_s > 0u) {
        float max_level = level_pct;
        for (uint8_t i = 0; i < st->count; i++) {
            uint8_t idx = (uint8_t)((st->head + SP_EVENT_HISTORY - 1u - i) % SP_EVENT_HISTORY);
            uint32_t age = t_s - st->t_s[idx]; /* aritmética sem sinal tolera wrap */
            if (age > cfg->drop_window_s) {
                break; /* mais antigos que a janela */
            }
            if (st->level[idx] > max_level) {
                max_level = st->level[idx];
            }
        }
        if (max_level - level_pct >= cfg->drop_threshold_pct) {
            flags |= SP_EVT_RAPID_DROP;
            history_clear(st); /* evita disparos repetidos para a mesma queda */
        }
    }

    history_push(st, cfg->drop_window_s, t_s, level_pct);
    return flags;
}
