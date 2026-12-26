/*
 * Tipos comuns do núcleo de processamento de sinal.
 *
 * Este componente é C99 puro, sem dependência de ESP-IDF, FreeRTOS ou
 * hardware: compila no host (testes) e em qualquer MCU (ESP32-C3 hoje,
 * STM32WL na Linha Pro).
 *
 * Observação: o ESP32-C3 não tem FPU; todo cálculo usa `float` (soft-float),
 * o que é suficiente para a taxa de medição deste produto.
 */
#ifndef SP_TYPES_H
#define SP_TYPES_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

/** Estado do sensor, espelha `sensor_status` do contrato de telemetria. */
typedef enum {
    SP_SENSOR_OK = 0,
    SP_SENSOR_TIMEOUT,        /**< "SENSOR_TIMEOUT" */
    SP_SENSOR_CHECKSUM_ERROR, /**< "CHECKSUM_ERROR" */
    SP_SENSOR_OUT_OF_RANGE,   /**< "OUT_OF_RANGE"   */
} sp_sensor_status_t;

/** Texto exato usado no JSON de telemetria. */
const char *sp_sensor_status_str(sp_sensor_status_t status);

/** Códigos de retorno do componente. */
typedef enum {
    SP_OK = 0,
    SP_ERR_INVALID_ARG,
    SP_ERR_INVALID_CALIBRATION,
    SP_ERR_INVALID_GEOMETRY,
    SP_ERR_BEYOND_EMPTY, /**< Distância além do fundo + margem: eco falso. */
} sp_err_t;

#ifdef __cplusplus
}
#endif

#endif /* SP_TYPES_H */
