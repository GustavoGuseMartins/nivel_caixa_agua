/*
 * Temperatura interna do ESP32-C3 (sensor do próprio chip).
 *
 * Não é a temperatura do ar na caixa: com o Wi-Fi ligado o chip fica alguns
 * graus acima do ambiente. Serve para correlacionar a deriva da medida
 * ultrassônica com o calor (docs/architecture.md, questão da deriva térmica).
 */
#ifndef CHIP_TEMP_H
#define CHIP_TEMP_H

#include <stdbool.h>

#include "esp_err.h"

/** Instala e liga o sensor. Falha não é fatal: chip_temp_read passa a devolver false. */
esp_err_t chip_temp_init(void);

/** Lê em °C. false se o sensor não estiver disponível. */
bool chip_temp_read(float *out_c);

#endif /* CHIP_TEMP_H */
