/*
 * Backoff exponencial com jitter (Wi-Fi, MQTT, OTA).
 *
 *   atraso = min(max_ms, base_ms * 2^tentativa) * (1 ± jitter_pct/100)
 *
 * O jitter evita que milhares de aparelhos reconectem ao mesmo tempo depois
 * de uma queda do roteador ou do broker. O número aleatório é injetado para
 * manter a função determinística nos testes.
 */
#ifndef BACKOFF_H
#define BACKOFF_H

#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct {
    uint32_t base_ms;
    uint32_t max_ms;
    uint8_t  jitter_pct; /**< 0 a 100 */
    uint32_t attempt;
} backoff_t;

void     backoff_init(backoff_t *b, uint32_t base_ms, uint32_t max_ms, uint8_t jitter_pct);
/** Devolve o próximo atraso e avança a tentativa. `rand32` é qualquer valor aleatório. */
uint32_t backoff_next_ms(backoff_t *b, uint32_t rand32);
void     backoff_reset(backoff_t *b);

#ifdef __cplusplus
}
#endif

#endif /* BACKOFF_H */
