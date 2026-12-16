#include "backoff.h"

void backoff_init(backoff_t *b, uint32_t base_ms, uint32_t max_ms, uint8_t jitter_pct)
{
    b->base_ms = base_ms ? base_ms : 1u;
    b->max_ms = max_ms >= b->base_ms ? max_ms : b->base_ms;
    b->jitter_pct = jitter_pct > 100u ? 100u : jitter_pct;
    b->attempt = 0;
}

void backoff_reset(backoff_t *b)
{
    b->attempt = 0;
}

uint32_t backoff_next_ms(backoff_t *b, uint32_t rand32)
{
    uint32_t shift = b->attempt < 31u ? b->attempt : 31u;
    uint64_t delay = (uint64_t)b->base_ms << shift;
    if (delay > b->max_ms) {
        delay = b->max_ms;
    }
    if (b->attempt < UINT32_MAX) {
        b->attempt++;
    }

    if (b->jitter_pct > 0u && delay > 0u) {
        /* fator em [-jitter, +jitter] com resolução de 1/1000 */
        int64_t span = (int64_t)b->jitter_pct * 10; /* em milésimos */
        int64_t r = (int64_t)(rand32 % (uint32_t)(2 * span + 1)) - span;
        int64_t jittered = (int64_t)delay + ((int64_t)delay * r) / 1000;
        if (jittered < 1) {
            jittered = 1;
        }
        delay = (uint64_t)jittered;
    }
    return delay > UINT32_MAX ? UINT32_MAX : (uint32_t)delay;
}
