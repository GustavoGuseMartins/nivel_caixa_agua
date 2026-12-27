#include "sp_level.h"

#define SP_PI 3.14159265358979f

sp_err_t sp_calibration_validate(const sp_calibration_t *cal)
{
    if (!cal) {
        return SP_ERR_INVALID_ARG;
    }
    if (cal->d_full_mm < SP_CAL_MIN_FULL_MM) {
        return SP_ERR_INVALID_CALIBRATION;
    }
    if (cal->d_empty_mm < cal->d_full_mm + SP_CAL_MIN_SPAN_MM) {
        return SP_ERR_INVALID_CALIBRATION;
    }
    if (cal->d_empty_mm > SP_CAL_MAX_EMPTY_MM) {
        return SP_ERR_INVALID_CALIBRATION;
    }
    return SP_OK;
}

static float clampf(float v, float lo, float hi)
{
    return v < lo ? lo : (v > hi ? hi : v);
}

float sp_max_distance_mm(const sp_calibration_t *cal)
{
    float margin = (float)cal->d_empty_mm * SP_EMPTY_MARGIN_PCT / 100.0f;
    if (margin < SP_EMPTY_MARGIN_MIN_MM) {
        margin = SP_EMPTY_MARGIN_MIN_MM;
    }
    return (float)cal->d_empty_mm + margin;
}

sp_err_t sp_level_pct(const sp_calibration_t *cal, float distance_mm, float *out_pct)
{
    if (!out_pct) {
        return SP_ERR_INVALID_ARG;
    }
    sp_err_t err = sp_calibration_validate(cal);
    if (err != SP_OK) {
        return err;
    }
    if (distance_mm > sp_max_distance_mm(cal)) {
        return SP_ERR_BEYOND_EMPTY;
    }
    float span = (float)cal->d_empty_mm - (float)cal->d_full_mm;
    float pct = ((float)cal->d_empty_mm - distance_mm) / span * 100.0f;
    *out_pct = clampf(pct, 0.0f, 100.0f);
    return SP_OK;
}

sp_err_t sp_geometry_validate(const sp_geometry_t *geom)
{
    if (!geom) {
        return SP_ERR_INVALID_ARG;
    }
    switch (geom->type) {
    case SP_GEOM_NONE:
        return SP_OK;
    case SP_GEOM_CYLINDER:
        return geom->a_mm > 0 ? SP_OK : SP_ERR_INVALID_GEOMETRY;
    case SP_GEOM_RECTANGULAR:
    case SP_GEOM_FRUSTUM:
        return (geom->a_mm > 0 && geom->b_mm > 0) ? SP_OK : SP_ERR_INVALID_GEOMETRY;
    }
    return SP_ERR_INVALID_GEOMETRY;
}

sp_err_t sp_volume_liters(const sp_calibration_t *cal, const sp_geometry_t *geom,
                          float distance_mm, float *out_liters)
{
    if (!out_liters) {
        return SP_ERR_INVALID_ARG;
    }
    sp_err_t err = sp_calibration_validate(cal);
    if (err != SP_OK) {
        return err;
    }
    err = sp_geometry_validate(geom);
    if (err != SP_OK) {
        return err;
    }
    if (geom->type == SP_GEOM_NONE) {
        return SP_ERR_INVALID_GEOMETRY;
    }
    if (distance_mm > sp_max_distance_mm(cal)) {
        return SP_ERR_BEYOND_EMPTY;
    }

    float H = (float)cal->d_empty_mm - (float)cal->d_full_mm;
    float h = clampf((float)cal->d_empty_mm - distance_mm, 0.0f, H);
    float a = (float)geom->a_mm;
    float b = (float)geom->b_mm;
    float vol_mm3 = 0.0f;

    switch (geom->type) {
    case SP_GEOM_CYLINDER: {
        float r = a / 2.0f;
        vol_mm3 = SP_PI * r * r * h;
        break;
    }
    case SP_GEOM_RECTANGULAR:
        vol_mm3 = a * b * h;
        break;
    case SP_GEOM_FRUSTUM: {
        /* Raio varia linearmente do fundo (a) até o nível 100 % (b). */
        float rb = a / 2.0f;
        float rt = b / 2.0f;
        float rh = rb + (rt - rb) * (h / H);
        vol_mm3 = SP_PI * h / 3.0f * (rb * rb + rb * rh + rh * rh);
        break;
    }
    case SP_GEOM_NONE:
        break;
    }

    *out_liters = vol_mm3 / 1.0e6f;
    return SP_OK;
}
