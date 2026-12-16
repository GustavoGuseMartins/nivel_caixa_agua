#ifndef APP_H
#define APP_H

#include <stdbool.h>
#include <stdint.h>

#include "button_fsm.h"
#include "freertos/FreeRTOS.h"
#include "freertos/queue.h"

/** Eventos do botão chegam por esta fila (criada em main.c). */
typedef struct {
    button_event_t evt;
} button_msg_t;

/** Operação normal: mede, transmite, recebe config/comandos, OTA. Não retorna. */
void app_run(QueueHandle_t button_queue, uint32_t boot_count, bool came_from_recovery);

/** Desliga ("Deep Sleep") de forma ordenada; acorda com toque no botão. Não retorna. */
void app_enter_deep_sleep(void);

#endif /* APP_H */
