/*
 * LED de status (GPIO6) com padrões não bloqueantes (esp_timer).
 */
#ifndef LED_H
#define LED_H

#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    LED_OFF = 0,
    LED_ON,          /**< Aceso fixo (feedback "reset de fábrica" ao segurar 10 s). */
    LED_NORMAL,      /**< Pulso curto a cada 5 s. */
    LED_PAIRING,     /**< 2 Hz. */
    LED_ERROR,       /**< Piscada dupla lenta. */
    LED_OTA,         /**< Cintilação rápida durante download. */
    LED_BOOT,        /**< 3 piscadas rápidas e depois LED_NORMAL. */
} led_pattern_t;

esp_err_t     led_init(int gpio);
void          led_set(led_pattern_t pattern);
led_pattern_t led_get(void);

#ifdef __cplusplus
}
#endif

#endif /* LED_H */
