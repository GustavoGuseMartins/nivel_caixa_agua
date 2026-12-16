/*
 * Botão da tampa (GPIO3, ativo em LOW, pull-up externo de 10 kΩ).
 * Uma task lê o pino a cada 20 ms e alimenta button_fsm (app_core).
 */
#ifndef BUTTON_H
#define BUTTON_H

#include <stdbool.h>

#include "button_fsm.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

/** Chamado na task do botão: deve ser rápido (ex.: postar numa fila). */
typedef void (*button_cb_t)(button_event_t evt, void *ctx);

esp_err_t button_init(int gpio, button_cb_t cb, void *ctx);
bool      button_is_pressed(void);

/** Habilita o wake do Deep Sleep por nível baixo no GPIO do botão. */
esp_err_t button_enable_deep_sleep_wakeup(void);

#ifdef __cplusplus
}
#endif

#endif /* BUTTON_H */
