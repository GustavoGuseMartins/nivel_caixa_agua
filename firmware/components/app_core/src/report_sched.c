#include "report_sched.h"

#include <math.h>

#include "sp_event.h"

report_reason_t report_decide(const report_cfg_t *cfg, const report_state_t *st, uint32_t now_s,
                              sp_sensor_status_t status, float level_pct, uint32_t event_flags)
{
    if (!st->has_last) {
        return REPORT_FIRST;
    }
    if (event_flags & (SP_EVT_LOW_LEVEL | SP_EVT_LOW_LEVEL_CLEARED | SP_EVT_RAPID_DROP)) {
        return REPORT_CRITICAL;
    }

    uint32_t elapsed = now_s - st->last_t_s;

    if (status != st->last_status && elapsed >= cfg->min_gap_s) {
        return REPORT_STATUS_CHANGE;
    }
    if (elapsed < cfg->report_interval_s) {
        return REPORT_NONE;
    }
    if (cfg->deadband_pct <= 0.0f || status != SP_SENSOR_OK || !st->last_level_valid) {
        return REPORT_PERIODIC;
    }
    if (fabsf(level_pct - st->last_level) >= cfg->deadband_pct) {
        return REPORT_PERIODIC;
    }
    if (elapsed >= cfg->heartbeat_s) {
        return REPORT_PERIODIC;
    }
    return REPORT_NONE;
}

void report_mark_sent(report_state_t *st, uint32_t now_s, sp_sensor_status_t status, float level_pct)
{
    st->has_last = true;
    st->last_t_s = now_s;
    st->last_status = status;
    st->last_level_valid = (status == SP_SENSOR_OK);
    if (st->last_level_valid) {
        st->last_level = level_pct;
    }
}
