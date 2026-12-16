#include "button.h"

#include "driver/gpio.h"
#include "esp_log.h"
#include "esp_sleep.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

static const char *TAG = "button";

#define BUTTON_POLL_MS 20

static int s_gpio = -1;
static button_cb_t s_cb;
static void *s_ctx;

static uint32_t now_ms(void)
{
    return (uint32_t)(esp_timer_get_time() / 1000);
}

bool button_is_pressed(void)
{
    return s_gpio >= 0 && gpio_get_level(s_gpio) == 0;
}

static void button_task(void *arg)
{
    (void)arg;
    button_fsm_config_t cfg;
    button_fsm_config_default(&cfg);
    button_fsm_t fsm;
    button_fsm_init(&fsm, &cfg, now_ms(), button_is_pressed());

    for (;;) {
        button_event_t e = button_fsm_update(&fsm, now_ms(), button_is_pressed());
        if (e != BTN_EVT_NONE) {
            ESP_LOGI(TAG, "%s", button_event_str(e));
            if (s_cb) {
                s_cb(e, s_ctx);
            }
        }
        vTaskDelay(pdMS_TO_TICKS(BUTTON_POLL_MS));
    }
}

esp_err_t button_init(int gpio, button_cb_t cb, void *ctx)
{
    s_gpio = gpio;
    s_cb = cb;
    s_ctx = ctx;
    const gpio_config_t gc = {
        .pin_bit_mask = 1ULL << gpio,
        .mode = GPIO_MODE_INPUT,
        .pull_up_en = GPIO_PULLUP_ENABLE, /* reforço do pull-up externo */
    };
    esp_err_t err = gpio_config(&gc);
    if (err != ESP_OK) {
        return err;
    }
    if (xTaskCreate(button_task, "button", 3072, NULL, 5, NULL) != pdPASS) {
        return ESP_ERR_NO_MEM;
    }
    return ESP_OK;
}

esp_err_t button_enable_deep_sleep_wakeup(void)
{
    if (s_gpio < 0) {
        return ESP_ERR_INVALID_STATE;
    }
    return esp_deep_sleep_enable_gpio_wakeup(1ULL << s_gpio, ESP_GPIO_WAKEUP_GPIO_LOW);
}
