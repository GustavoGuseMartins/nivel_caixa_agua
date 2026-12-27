#include "dev_config.h"

#include <math.h>
#include <string.h>

#include "cJSON.h"

void dev_config_default(dev_config_t *c)
{
    memset(c, 0, sizeof(*c));
    c->config_version = 0; /* 0 = nunca recebeu config do backend */
    c->cal.d_empty_mm = 1000;
    c->cal.d_full_mm = 200;
    c->geom.type = SP_GEOM_NONE;
    c->report_interval_s = 600;
    c->measure_interval_s = 60;
    c->heartbeat_interval_s = 1800;
    c->report_deadband_pct = 0.0f;
    c->low_level_threshold_pct = 20.0f;
    c->hysteresis_pct = 5.0f;
    c->rapid_drop_threshold_pct = 0.0f;
    c->rapid_drop_window_s = 1800;
    c->ota_beta = false;
}

const char *dev_config_err_str(dev_config_err_t e)
{
    switch (e) {
    case DEV_CFG_OK:              return "OK";
    case DEV_CFG_ERR_JSON:        return "INVALID_JSON";
    case DEV_CFG_ERR_MISSING:     return "MISSING_FIELD";
    case DEV_CFG_ERR_RANGE:       return "OUT_OF_RANGE";
    case DEV_CFG_ERR_CALIBRATION: return "INVALID_CALIBRATION";
    case DEV_CFG_ERR_GEOMETRY:    return "INVALID_GEOMETRY";
    }
    return "?";
}

static bool in_range_u(uint32_t v, uint32_t lo, uint32_t hi) { return v >= lo && v <= hi; }
static bool in_range_f(float v, float lo, float hi) { return isfinite(v) && v >= lo && v <= hi; }

dev_config_err_t dev_config_validate(const dev_config_t *c)
{
    if (sp_calibration_validate(&c->cal) != SP_OK) {
        return DEV_CFG_ERR_CALIBRATION;
    }
    if (sp_geometry_validate(&c->geom) != SP_OK) {
        return DEV_CFG_ERR_GEOMETRY;
    }
    if (!in_range_u(c->report_interval_s, 300, 900) ||
        !in_range_u(c->measure_interval_s, 15, 300) ||
        !in_range_u(c->heartbeat_interval_s, 300, 3600) ||
        !in_range_u(c->rapid_drop_window_s, 60, 7200) ||
        !in_range_f(c->report_deadband_pct, 0, 10) ||
        !in_range_f(c->low_level_threshold_pct, 0, 100) ||
        !in_range_f(c->hysteresis_pct, 0, 30) ||
        !in_range_f(c->rapid_drop_threshold_pct, 0, 100)) {
        return DEV_CFG_ERR_RANGE;
    }
    if (c->low_level_threshold_pct + c->hysteresis_pct > DEV_CFG_MAX_REARM_PCT) {
        return DEV_CFG_ERR_RANGE;
    }
    if (c->measure_interval_s > c->report_interval_s) {
        return DEV_CFG_ERR_RANGE;
    }
    return DEV_CFG_OK;
}

/* Lê inteiro não negativo; devolve false se ausente; marca erro se tipo errado. */
static bool get_uint(const cJSON *obj, const char *key, uint32_t *out, bool *type_err)
{
    const cJSON *it = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (!it || cJSON_IsNull(it)) {
        return false;
    }
    if (!cJSON_IsNumber(it) || it->valuedouble < 0 || it->valuedouble > 4294967295.0 ||
        it->valuedouble != floor(it->valuedouble)) {
        *type_err = true;
        return false;
    }
    *out = (uint32_t)it->valuedouble;
    return true;
}

static bool get_float(const cJSON *obj, const char *key, float *out, bool *type_err)
{
    const cJSON *it = cJSON_GetObjectItemCaseSensitive(obj, key);
    if (!it || cJSON_IsNull(it)) {
        return false;
    }
    if (!cJSON_IsNumber(it)) {
        *type_err = true;
        return false;
    }
    *out = (float)it->valuedouble;
    return true;
}

dev_config_err_t dev_config_from_json(const char *json, size_t len,
                                      const dev_config_t *base, dev_config_t *out)
{
    cJSON *root = cJSON_ParseWithLength(json, len);
    if (!root || !cJSON_IsObject(root)) {
        cJSON_Delete(root);
        return DEV_CFG_ERR_JSON;
    }

    dev_config_t c = *base;
    bool type_err = false;
    dev_config_err_t err = DEV_CFG_OK;
    uint32_t u;

    /* Obrigatórios pelo schema */
    bool has_version = get_uint(root, "config_version", &c.config_version, &type_err);
    bool has_report = get_uint(root, "report_interval_s", &c.report_interval_s, &type_err);
    bool has_measure = get_uint(root, "measure_interval_s", &c.measure_interval_s, &type_err);
    bool has_low = get_float(root, "low_level_threshold_pct", &c.low_level_threshold_pct, &type_err);
    bool has_hyst = get_float(root, "hysteresis_pct", &c.hysteresis_pct, &type_err);

    const cJSON *cal = cJSON_GetObjectItemCaseSensitive(root, "calibration");
    bool has_cal = false;
    if (cJSON_IsObject(cal)) {
        uint32_t de = 0, df = 0;
        bool a = get_uint(cal, "d_empty_mm", &de, &type_err);
        bool b = get_uint(cal, "d_full_mm", &df, &type_err);
        if (a && b) {
            if (de > UINT16_MAX || df > UINT16_MAX) {
                err = DEV_CFG_ERR_CALIBRATION;
            }
            c.cal.d_empty_mm = (uint16_t)de;
            c.cal.d_full_mm = (uint16_t)df;
            has_cal = true;
        }
    }

    if (!(has_version && has_report && has_measure && has_low && has_hyst && has_cal)) {
        err = type_err ? DEV_CFG_ERR_RANGE : DEV_CFG_ERR_MISSING;
        goto done;
    }
    if (c.config_version < 1) {
        err = DEV_CFG_ERR_RANGE;
        goto done;
    }

    /* Opcionais */
    get_uint(root, "heartbeat_interval_s", &c.heartbeat_interval_s, &type_err);
    get_float(root, "report_deadband_pct", &c.report_deadband_pct, &type_err);
    get_float(root, "rapid_drop_threshold_pct", &c.rapid_drop_threshold_pct, &type_err);
    get_uint(root, "rapid_drop_window_s", &c.rapid_drop_window_s, &type_err);

    const cJSON *geom = cJSON_GetObjectItemCaseSensitive(root, "geometry");
    if (geom && cJSON_IsNull(geom)) {
        memset(&c.geom, 0, sizeof(c.geom));
        c.geom.type = SP_GEOM_NONE;
    } else if (cJSON_IsObject(geom)) {
        const cJSON *type = cJSON_GetObjectItemCaseSensitive(geom, "type");
        const char *t = cJSON_IsString(type) ? type->valuestring : "";
        memset(&c.geom, 0, sizeof(c.geom));
        if (strcmp(t, "cylinder") == 0) {
            c.geom.type = SP_GEOM_CYLINDER;
        } else if (strcmp(t, "rectangular") == 0) {
            c.geom.type = SP_GEOM_RECTANGULAR;
        } else if (strcmp(t, "frustum") == 0) {
            c.geom.type = SP_GEOM_FRUSTUM;
        } else {
            err = DEV_CFG_ERR_GEOMETRY;
            goto done;
        }
        if (get_uint(geom, "a_mm", &u, &type_err)) {
            c.geom.a_mm = u > UINT16_MAX ? 0 : (uint16_t)u;
        }
        if (get_uint(geom, "b_mm", &u, &type_err)) {
            c.geom.b_mm = u > UINT16_MAX ? 0 : (uint16_t)u;
        }
    } else if (geom) {
        err = DEV_CFG_ERR_GEOMETRY;
        goto done;
    }

    const cJSON *chan = cJSON_GetObjectItemCaseSensitive(root, "ota_channel");
    if (cJSON_IsString(chan)) {
        c.ota_beta = strcmp(chan->valuestring, "beta") == 0;
    }

    if (type_err) {
        err = DEV_CFG_ERR_RANGE;
        goto done;
    }
    if (err == DEV_CFG_OK) {
        err = dev_config_validate(&c);
    }

done:
    cJSON_Delete(root);
    if (err == DEV_CFG_OK) {
        *out = c;
    }
    return err;
}
