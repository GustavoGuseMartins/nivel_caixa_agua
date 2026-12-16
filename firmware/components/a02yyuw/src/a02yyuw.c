#include "a02yyuw.h"

#include <stdlib.h>
#include <string.h>

#include "a02yyuw_parser.h"
#include "driver/gpio.h"
#include "esp_check.h"
#include "esp_log.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"

static const char *TAG = "a02yyuw";

#define A02_BAUD          9600
#define A02_RX_BUF_SIZE   256
#define A02_READ_CHUNK    16
#define A02_READ_WAIT_MS  20
#define A02_TRIGGER_BYTE  0x55

struct a02yyuw {
    a02yyuw_config_t cfg;
};

esp_err_t a02yyuw_init(const a02yyuw_config_t *cfg, a02yyuw_handle_t *out)
{
    ESP_RETURN_ON_FALSE(cfg && out, ESP_ERR_INVALID_ARG, TAG, "invalid arg");

    struct a02yyuw *h = calloc(1, sizeof(*h));
    ESP_RETURN_ON_FALSE(h, ESP_ERR_NO_MEM, TAG, "no mem");
    h->cfg = *cfg;

    const uart_config_t uc = {
        .baud_rate = A02_BAUD,
        .data_bits = UART_DATA_8_BITS,
        .parity = UART_PARITY_DISABLE,
        .stop_bits = UART_STOP_BITS_1,
        .flow_ctrl = UART_HW_FLOWCTRL_DISABLE,
        .source_clk = UART_SCLK_DEFAULT,
    };

    esp_err_t err = uart_driver_install(cfg->uart_num, A02_RX_BUF_SIZE, 0, 0, NULL, 0);
    if (err == ESP_OK) {
        err = uart_param_config(cfg->uart_num, &uc);
    }
    if (err == ESP_OK) {
        int tx = (cfg->mode == A02YYUW_MODE_REALTIME) ? UART_PIN_NO_CHANGE : cfg->tx_gpio;
        err = uart_set_pin(cfg->uart_num, tx, cfg->rx_gpio, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE);
    }
    if (err == ESP_OK && cfg->mode == A02YYUW_MODE_REALTIME) {
        const gpio_config_t gc = {
            .pin_bit_mask = 1ULL << cfg->tx_gpio,
            .mode = GPIO_MODE_OUTPUT,
        };
        err = gpio_config(&gc);
        if (err == ESP_OK) {
            err = gpio_set_level(cfg->tx_gpio, 0);
        }
    }
    if (err != ESP_OK) {
        ESP_LOGE(TAG, "init failed: %s", esp_err_to_name(err));
        uart_driver_delete(cfg->uart_num);
        free(h);
        return err;
    }

    *out = h;
    return ESP_OK;
}

void a02yyuw_deinit(a02yyuw_handle_t h)
{
    if (!h) {
        return;
    }
    uart_driver_delete(h->cfg.uart_num);
    free(h);
}

esp_err_t a02yyuw_read_burst(a02yyuw_handle_t h, uint16_t *out, size_t n,
                             a02yyuw_burst_stats_t *stats)
{
    ESP_RETURN_ON_FALSE(h && out && stats && n > 0, ESP_ERR_INVALID_ARG, TAG, "invalid arg");
    memset(stats, 0, sizeof(*stats));

    /* O sensor transmite continuamente: descarta frames antigos do buffer. */
    uart_flush_input(h->cfg.uart_num);

    a02_parser_t parser;
    a02_parser_reset(&parser);

    const int64_t frame_timeout_us = (int64_t)h->cfg.frame_timeout_ms * 1000;
    int64_t last_frame_us = esp_timer_get_time();
    bool need_trigger = (h->cfg.mode == A02YYUW_MODE_TRIGGERED);
    size_t got = 0;
    uint8_t chunk[A02_READ_CHUNK];

    while (got < n) {
        if (need_trigger) {
            const uint8_t t = A02_TRIGGER_BYTE;
            uart_write_bytes(h->cfg.uart_num, &t, 1);
            need_trigger = false;
        }

        int len = uart_read_bytes(h->cfg.uart_num, chunk, sizeof(chunk),
                                  pdMS_TO_TICKS(A02_READ_WAIT_MS));
        for (int i = 0; i < len && got < n; i++) {
            uint16_t mm;
            if (a02_parser_feed(&parser, chunk[i], &mm) == A02_PARSE_FRAME) {
                out[got++] = mm;
                last_frame_us = esp_timer_get_time();
                need_trigger = (h->cfg.mode == A02YYUW_MODE_TRIGGERED);
            }
        }

        if (esp_timer_get_time() - last_frame_us > frame_timeout_us) {
            stats->timed_out = true;
            break;
        }
    }

    stats->frames_ok = (uint16_t)got;
    stats->checksum_errors = (uint16_t)parser.checksum_errors;
    stats->bytes_received = parser.bytes_received;
    return ESP_OK;
}
