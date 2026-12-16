#include "button_fsm.h"

#include <string.h>

void button_fsm_config_default(button_fsm_config_t *cfg)
{
    cfg->debounce_ms = 30;
    cfg->pairing_ms = 3000;
    cfg->sleep_ms = 5000;
    cfg->reset_ms = 10000;
}

void button_fsm_init(button_fsm_t *f, const button_fsm_config_t *cfg, uint32_t now_ms, bool raw_pressed)
{
    memset(f, 0, sizeof(*f));
    f->cfg = *cfg;
    f->raw = raw_pressed;
    f->raw_since_ms = now_ms;
    f->pressed = raw_pressed;
    f->armed = !raw_pressed;
}

const char *button_event_str(button_event_t e)
{
    switch (e) {
    case BTN_EVT_NONE:                 return "NONE";
    case BTN_EVT_PRESSED:              return "PRESSED";
    case BTN_EVT_HOLD_PAIRING:         return "HOLD_PAIRING";
    case BTN_EVT_HOLD_SLEEP:           return "HOLD_SLEEP";
    case BTN_EVT_HOLD_RESET:           return "HOLD_RESET";
    case BTN_EVT_SHORT_PRESS:          return "SHORT_PRESS";
    case BTN_EVT_ACTION_PAIRING:       return "ACTION_PAIRING";
    case BTN_EVT_ACTION_SLEEP:         return "ACTION_SLEEP";
    case BTN_EVT_ACTION_FACTORY_RESET: return "ACTION_FACTORY_RESET";
    }
    return "?";
}

button_event_t button_fsm_update(button_fsm_t *f, uint32_t now_ms, bool raw_pressed)
{
    if (raw_pressed != f->raw) {
        f->raw = raw_pressed;
        f->raw_since_ms = now_ms;
    }

    bool stable = (uint32_t)(now_ms - f->raw_since_ms) >= f->cfg.debounce_ms;

    if (stable && f->raw != f->pressed) {
        f->pressed = f->raw;
        if (f->pressed) {
            if (!f->armed) {
                return BTN_EVT_NONE;
            }
            f->press_start_ms = now_ms;
            f->stage = 0;
            return BTN_EVT_PRESSED;
        }
        /* soltou */
        if (!f->armed) {
            f->armed = true;
            return BTN_EVT_NONE;
        }
        switch (f->stage) {
        case 0:  return BTN_EVT_SHORT_PRESS;
        case 1:  return BTN_EVT_ACTION_PAIRING;
        case 2:  return BTN_EVT_ACTION_SLEEP;
        default: return BTN_EVT_ACTION_FACTORY_RESET;
        }
    }

    if (f->pressed && f->armed) {
        uint32_t held = now_ms - f->press_start_ms;
        if (f->stage == 0 && held >= f->cfg.pairing_ms) {
            f->stage = 1;
            return BTN_EVT_HOLD_PAIRING;
        }
        if (f->stage == 1 && held >= f->cfg.sleep_ms) {
            f->stage = 2;
            return BTN_EVT_HOLD_SLEEP;
        }
        if (f->stage == 2 && held >= f->cfg.reset_ms) {
            f->stage = 3;
            return BTN_EVT_HOLD_RESET;
        }
    }
    return BTN_EVT_NONE;
}
