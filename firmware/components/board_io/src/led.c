#include "led.h"

#include <stdbool.h>
#include <stddef.h>

#include "driver/gpio.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"

/* Passos alternados: aceso, apagado, aceso, ... (ms). */
typedef struct {
    const uint16_t *steps;
    uint8_t         n;
    bool            repeat;
    led_pattern_t   next; /* usado quando repeat == false */
} pattern_def_t;

static const uint16_t S_NORMAL[]  = {60, 4940};
static const uint16_t S_PAIRING[] = {250, 250};
static const uint16_t S_ERROR[]   = {150, 200, 150, 1500};
static const uint16_t S_OTA[]     = {60, 60};
static const uint16_t S_BOOT[]    = {80, 80, 80, 80, 80, 400};

static const pattern_def_t PATTERNS[] = {
    [LED_OFF]     = {NULL, 0, false, LED_OFF},
    [LED_ON]      = {NULL, 0, false, LED_ON},
    [LED_NORMAL]  = {S_NORMAL, 2, true, LED_NORMAL},
    [LED_PAIRING] = {S_PAIRING, 2, true, LED_PAIRING},
    [LED_ERROR]   = {S_ERROR, 4, true, LED_ERROR},
    [LED_OTA]     = {S_OTA, 2, true, LED_OTA},
    [LED_BOOT]    = {S_BOOT, 6, false, LED_NORMAL},
};

static int s_gpio = -1;
static esp_timer_handle_t s_timer;
static portMUX_TYPE s_lock = portMUX_INITIALIZER_UNLOCKED;
static led_pattern_t s_pattern = LED_OFF;
static uint8_t s_step;
static uint32_t s_gen; /* invalida callbacks atrasados após led_set() */

static void apply_step_locked(uint32_t *delay_ms, int *level)
{
    const pattern_def_t *p = &PATTERNS[s_pattern];
    if (!p->steps) {
        *level = (s_pattern == LED_ON);
        *delay_ms = 0;
        return;
    }
    if (s_step >= p->n) {
        if (p->repeat) {
            s_step = 0;
        } else {
            s_pattern = p->next;
            s_step = 0;
            apply_step_locked(delay_ms, level);
            return;
        }
    }
    *level = (s_step % 2u) == 0u;
    *delay_ms = p->steps[s_step];
    s_step++;
}

static void run_step(uint32_t gen)
{
    uint32_t delay_ms = 0;
    int level = 0;
    portENTER_CRITICAL(&s_lock);
    if (gen != s_gen) {
        portEXIT_CRITICAL(&s_lock);
        return;
    }
    apply_step_locked(&delay_ms, &level);
    portEXIT_CRITICAL(&s_lock);

    gpio_set_level(s_gpio, level);
    if (delay_ms > 0) {
        esp_timer_start_once(s_timer, (uint64_t)delay_ms * 1000u);
    }
}

static void timer_cb(void *arg)
{
    (void)arg;
    uint32_t gen;
    portENTER_CRITICAL(&s_lock);
    gen = s_gen;
    portEXIT_CRITICAL(&s_lock);
    run_step(gen);
}

esp_err_t led_init(int gpio)
{
    s_gpio = gpio;
    const gpio_config_t gc = {
        .pin_bit_mask = 1ULL << gpio,
        .mode = GPIO_MODE_OUTPUT,
    };
    esp_err_t err = gpio_config(&gc);
    if (err != ESP_OK) {
        return err;
    }
    gpio_set_level(gpio, 0);
    const esp_timer_create_args_t args = {
        .callback = timer_cb,
        .name = "led",
    };
    return esp_timer_create(&args, &s_timer);
}

void led_set(led_pattern_t pattern)
{
    if (s_gpio < 0 || (unsigned)pattern >= sizeof(PATTERNS) / sizeof(PATTERNS[0])) {
        return;
    }
    esp_timer_stop(s_timer);
    uint32_t gen;
    portENTER_CRITICAL(&s_lock);
    s_pattern = pattern;
    s_step = 0;
    gen = ++s_gen;
    portEXIT_CRITICAL(&s_lock);
    run_step(gen);
}

led_pattern_t led_get(void)
{
    led_pattern_t p;
    portENTER_CRITICAL(&s_lock);
    p = s_pattern;
    portEXIT_CRITICAL(&s_lock);
    return p;
}
