/*
 * Máquina de estados do botão da tampa (GPIO3), independente de hardware.
 *
 * Recebe o nível lido periodicamente (pressionado = true) e devolve eventos:
 *
 *  Enquanto segura (feedback visual no LED):
 *    BTN_EVT_PRESSED -> BTN_EVT_HOLD_PAIRING (3 s) -> BTN_EVT_HOLD_SLEEP (5 s)
 *    -> BTN_EVT_HOLD_RESET (10 s)
 *
 *  Ao soltar (ação):
 *    < 3 s     BTN_EVT_SHORT_PRESS
 *    3 – 5 s   BTN_EVT_ACTION_PAIRING
 *    5 – 10 s  BTN_EVT_ACTION_SLEEP
 *    >= 10 s   BTN_EVT_ACTION_FACTORY_RESET
 *
 * A ação só acontece ao soltar: o usuário vê pelo LED em que faixa está e
 * pode passar de "pareamento" para "desligar" sem disparar o primeiro. Isso
 * também garante que o botão esteja solto antes do Deep Sleep (o wake é por
 * nível baixo).
 *
 * Se o botão já estiver pressionado na inicialização (ex.: o toque que
 * acordou do Deep Sleep), esse toque é ignorado até ser solto.
 */
#ifndef BUTTON_FSM_H
#define BUTTON_FSM_H

#include <stdbool.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    BTN_EVT_NONE = 0,
    BTN_EVT_PRESSED,
    BTN_EVT_HOLD_PAIRING,
    BTN_EVT_HOLD_SLEEP,
    BTN_EVT_HOLD_RESET,
    BTN_EVT_SHORT_PRESS,
    BTN_EVT_ACTION_PAIRING,
    BTN_EVT_ACTION_SLEEP,
    BTN_EVT_ACTION_FACTORY_RESET,
} button_event_t;

typedef struct {
    uint32_t debounce_ms;
    uint32_t pairing_ms;
    uint32_t sleep_ms;
    uint32_t reset_ms;
} button_fsm_config_t;

typedef struct {
    button_fsm_config_t cfg;
    bool     raw;          /**< Último nível bruto. */
    uint32_t raw_since_ms; /**< Desde quando o nível bruto está estável. */
    bool     pressed;      /**< Estado após debounce. */
    bool     armed;        /**< false até o primeiro "solto" estável. */
    uint32_t press_start_ms;
    uint8_t  stage;        /**< 0 nada, 1 pairing, 2 sleep, 3 reset */
} button_fsm_t;

/** debounce 30 ms, 3 s, 5 s, 10 s */
void button_fsm_config_default(button_fsm_config_t *cfg);
void button_fsm_init(button_fsm_t *f, const button_fsm_config_t *cfg, uint32_t now_ms, bool raw_pressed);
/** Chamar periodicamente (ex.: a cada 20 ms). Devolve no máximo um evento por chamada. */
button_event_t button_fsm_update(button_fsm_t *f, uint32_t now_ms, bool raw_pressed);
const char *button_event_str(button_event_t e);

#ifdef __cplusplus
}
#endif

#endif /* BUTTON_FSM_H */
