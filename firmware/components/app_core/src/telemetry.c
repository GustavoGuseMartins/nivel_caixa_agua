#include "telemetry.h"

#include <inttypes.h>
#include <math.h>
#include <stdarg.h>
#include <stdio.h>

#include "sp_event.h"

const char *telem_event_str(telem_event_t e)
{
    switch (e) {
    case TELEM_EVT_PERIODIC: return "periodic";
    case TELEM_EVT_CRITICAL: return "critical";
    case TELEM_EVT_BOOT:     return "boot";
    case TELEM_EVT_SHUTDOWN: return "shutdown";
    }
    return "periodic";
}

typedef struct {
    char  *buf;
    size_t len;
    size_t pos;
    bool   overflow;
} writer_t;

static void w_printf(writer_t *w, const char *fmt, ...)
{
    if (w->overflow) {
        return;
    }
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(w->buf + w->pos, w->len - w->pos, fmt, ap);
    va_end(ap);
    if (n < 0 || (size_t)n >= w->len - w->pos) {
        w->overflow = true;
        return;
    }
    w->pos += (size_t)n;
}

static void w_num_or_null(writer_t *w, const char *key, float v, bool valid)
{
    if (valid && isfinite(v)) {
        w_printf(w, ",\"%s\":%.1f", key, (double)v);
    } else {
        w_printf(w, ",\"%s\":null", key);
    }
}

/* device_id, fw_version e reset_reason são gerados pelo firmware (sem aspas
 * nem barras); mesmo assim, caracteres fora do ASCII seguro viram '_'. */
static void w_str(writer_t *w, const char *key, const char *s, bool leading_comma)
{
    w_printf(w, "%s\"%s\":\"", leading_comma ? "," : "", key);
    for (const char *p = s; *p; p++) {
        char c = *p;
        if (c == '"' || c == '\\' || (unsigned char)c < 0x20 || (unsigned char)c > 0x7e) {
            c = '_';
        }
        w_printf(w, "%c", c);
    }
    w_printf(w, "\"");
}

int telemetry_to_json(const telemetry_t *t, char *buf, size_t len)
{
    if (!t || !buf || len == 0) {
        return -1;
    }
    writer_t w = {.buf = buf, .len = len, .pos = 0, .overflow = false};
    bool ok = (t->sensor_status == SP_SENSOR_OK);

    w_printf(&w, "{");
    w_str(&w, "device_id", t->device_id, false);
    if (t->timestamp > 0) {
        w_printf(&w, ",\"timestamp\":%" PRId64, t->timestamp);
    } else {
        w_printf(&w, ",\"timestamp\":null");
    }
    w_num_or_null(&w, "distance_mm", t->distance_mm, ok);
    w_num_or_null(&w, "level_pct", t->level_pct, ok);
    w_printf(&w, ",\"rssi\":%d", t->rssi);
    w_printf(&w, ",\"sensor_status\":\"%s\"", sp_sensor_status_str(t->sensor_status));
    w_str(&w, "fw_version", t->fw_version, true);

    w_printf(&w, ",\"event\":\"%s\"", telem_event_str(t->event));
    if (t->event == TELEM_EVT_CRITICAL && t->critical_flags) {
        w_printf(&w, ",\"critical_reasons\":[");
        bool first = true;
        if (t->critical_flags & SP_EVT_LOW_LEVEL) {
            w_printf(&w, "\"LOW_LEVEL\"");
            first = false;
        }
        if (t->critical_flags & SP_EVT_LOW_LEVEL_CLEARED) {
            w_printf(&w, "%s\"LOW_LEVEL_CLEARED\"", first ? "" : ",");
            first = false;
        }
        if (t->critical_flags & SP_EVT_RAPID_DROP) {
            w_printf(&w, "%s\"RAPID_DROP\"", first ? "" : ",");
        }
        w_printf(&w, "]");
    }
    w_printf(&w, ",\"seq\":%" PRIu32, t->seq);
    w_printf(&w, ",\"boot_count\":%" PRIu32, t->boot_count);
    w_str(&w, "reset_reason", t->reset_reason, true);
    w_printf(&w, ",\"uptime_s\":%" PRIu32, t->uptime_s);
    w_printf(&w, ",\"free_heap\":%" PRIu32, t->free_heap);
    w_printf(&w, ",\"min_free_heap\":%" PRIu32, t->min_free_heap);
    w_printf(&w, ",\"valid_samples\":%u", (unsigned)t->valid_samples);
    w_num_or_null(&w, "stddev_mm", t->stddev_mm, ok && t->stddev_mm >= 0.0f);
    if (t->chip_temp_valid && isfinite(t->chip_temp_c) && t->chip_temp_c >= -40.0f && t->chip_temp_c <= 125.0f) {
        w_printf(&w, ",\"chip_temp_c\":%.1f", (double)t->chip_temp_c);
    }
    w_printf(&w, "}");

    return w.overflow ? -1 : (int)w.pos;
}
