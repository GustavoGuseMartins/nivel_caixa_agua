#include "sp_temporal.h"

#include <math.h>

/* Retorna true quando o salto foi confirmado e o filtro deve reiniciar. */
static bool jump_detected(float estimate, float z, float jump_mm, uint8_t confirm,
                          uint8_t *count, float *last_z)
{
    if (jump_mm <= 0.0f) {
        return false;
    }
    if (fabsf(z - estimate) > jump_mm) {
        /* Leituras que não concordam entre si não confirmam salto nenhum:
         * a contagem recomeça na mais recente. */
        if (*count > 0 && fabsf(z - *last_z) > jump_mm) {
            *count = 0;
        }
        *last_z = z;
        (*count)++;
        if (*count >= (confirm ? confirm : 1u)) {
            *count = 0;
            return true;
        }
    } else {
        *count = 0;
    }
    return false;
}

/* ---------------------------- EMA ---------------------------------------- */

void sp_ema_init(sp_ema_t *f, float alpha, float jump_mm, uint8_t jump_confirm)
{
    if (!f) {
        return;
    }
    if (alpha <= 0.0f || alpha > 1.0f) {
        alpha = 1.0f;
    }
    f->alpha = alpha;
    f->jump_mm = jump_mm;
    f->jump_confirm = jump_confirm;
    sp_ema_reset(f);
}

void sp_ema_reset(sp_ema_t *f)
{
    if (!f) {
        return;
    }
    f->value = 0.0f;
    f->initialized = false;
    f->jump_count = 0;
    f->jump_z = 0.0f;
}

float sp_ema_update(sp_ema_t *f, float z)
{
    if (!f->initialized) {
        f->value = z;
        f->initialized = true;
        return f->value;
    }
    if (jump_detected(f->value, z, f->jump_mm, f->jump_confirm, &f->jump_count, &f->jump_z)) {
        f->value = z;
        return f->value;
    }
    if (f->jump_count > 0) {
        /* Possível salto ainda não confirmado: mantém a estimativa. */
        return f->value;
    }
    f->value += f->alpha * (z - f->value);
    return f->value;
}

/* ------------------------- Kalman 1D ------------------------------------- */

void sp_kalman1d_init(sp_kalman1d_t *f, float q_mm2_per_s, float r_min_mm2,
                      float jump_mm, uint8_t jump_confirm, float max_gap_s)
{
    if (!f) {
        return;
    }
    f->max_gap_s = max_gap_s;
    f->q = q_mm2_per_s > 0.0f ? q_mm2_per_s : 0.0f;
    f->r_min = r_min_mm2 > 0.0f ? r_min_mm2 : 1.0f;
    f->jump_mm = jump_mm;
    f->jump_confirm = jump_confirm;
    sp_kalman1d_reset(f);
}

void sp_kalman1d_reset(sp_kalman1d_t *f)
{
    if (!f) {
        return;
    }
    f->x = 0.0f;
    f->p = 0.0f;
    f->stale_s = 0.0f;
    f->initialized = false;
    f->jump_count = 0;
    f->jump_z = 0.0f;
}

float sp_kalman1d_update(sp_kalman1d_t *f, float z, float r_mm2, float dt_s)
{
    float r = r_mm2 > f->r_min ? r_mm2 : f->r_min;
    if (dt_s < 0.0f) {
        dt_s = 0.0f;
    }

    f->stale_s += dt_s;
    if (f->max_gap_s > 0.0f && f->stale_s > f->max_gap_s) {
        sp_kalman1d_reset(f);
    }

    if (!f->initialized) {
        f->x = z;
        f->p = r;
        f->stale_s = 0.0f;
        f->initialized = true;
        return f->x;
    }

    /* Predição: nível constante + incerteza crescente com o tempo. */
    f->p += f->q * dt_s;

    if (jump_detected(f->x, z, f->jump_mm, f->jump_confirm, &f->jump_count, &f->jump_z)) {
        f->x = z;
        f->p = r;
        f->stale_s = 0.0f;
        return f->x;
    }
    if (f->jump_count > 0) {
        return f->x;
    }

    float k = f->p / (f->p + r);
    f->x += k * (z - f->x);
    f->p *= (1.0f - k);
    f->stale_s = 0.0f;
    return f->x;
}
