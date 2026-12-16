/*
 * Driver ESP-IDF do A02YYUW (UART1: RX = GPIO4, TX = GPIO5, 9600 8N1).
 *
 * O pino RX do sensor (ligado ao nosso GPIO5) seleciona o modo de saída —
 * confirmar no datasheet do lote:
 *  - PROCESSED: linha em nível alto/flutuante -> valor processado (~100-300 ms).
 *               GPIO5 fica como UART TX, cujo repouso é nível alto.
 *  - REALTIME:  linha em nível baixo -> valor em tempo real (~100 ms).
 *               GPIO5 vira GPIO de saída em nível baixo.
 *  - TRIGGERED: versão "UART controlled": cada byte enviado (borda de
 *               descida) dispara uma medição.
 */
#ifndef A02YYUW_H
#define A02YYUW_H

#include <stdbool.h>
#include <stddef.h>
#include <stdint.h>

#include "driver/uart.h"
#include "esp_err.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    A02YYUW_MODE_PROCESSED = 0,
    A02YYUW_MODE_REALTIME,
    A02YYUW_MODE_TRIGGERED,
} a02yyuw_mode_t;

typedef struct {
    uart_port_t    uart_num;
    int            rx_gpio;
    int            tx_gpio;
    a02yyuw_mode_t mode;
    uint32_t       frame_timeout_ms; /**< Sem frame válido por este tempo = timeout. */
} a02yyuw_config_t;

#define A02YYUW_DEFAULT_CONFIG() {          \
    .uart_num = UART_NUM_1,                 \
    .rx_gpio = 4,                           \
    .tx_gpio = 5,                           \
    .mode = A02YYUW_MODE_PROCESSED,         \
    .frame_timeout_ms = 600,                \
}

typedef struct {
    uint16_t frames_ok;
    uint16_t checksum_errors;
    uint32_t bytes_received;
    bool     timed_out;
} a02yyuw_burst_stats_t;

typedef struct a02yyuw *a02yyuw_handle_t;

esp_err_t a02yyuw_init(const a02yyuw_config_t *cfg, a02yyuw_handle_t *out);
void      a02yyuw_deinit(a02yyuw_handle_t h);

/**
 * Lê até `n` frames válidos, descartando o que estava no buffer da UART.
 * Retorna ESP_OK mesmo em timeout parcial: a classificação (OK / TIMEOUT /
 * CHECKSUM / OUT_OF_RANGE) é feita por sp_burst_process().
 */
esp_err_t a02yyuw_read_burst(a02yyuw_handle_t h, uint16_t *out, size_t n,
                             a02yyuw_burst_stats_t *stats);

#ifdef __cplusplus
}
#endif

#endif /* A02YYUW_H */
