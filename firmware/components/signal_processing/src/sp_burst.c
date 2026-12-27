#include "sp_burst.h"

#include <math.h>
#include <string.h>

const char *sp_sensor_status_str(sp_sensor_status_t status)
{
    switch (status) {
    case SP_SENSOR_OK:             return "OK";
    case SP_SENSOR_TIMEOUT:        return "SENSOR_TIMEOUT";
    case SP_SENSOR_CHECKSUM_ERROR: return "CHECKSUM_ERROR";
    case SP_SENSOR_OUT_OF_RANGE:   return "OUT_OF_RANGE";
    }
    return "SENSOR_TIMEOUT";
}

void sp_burst_config_default(sp_burst_config_t *cfg)
{
    if (!cfg) {
        return;
    }
    cfg->min_valid_mm = 30;
    cfg->max_valid_mm = 4500;
    cfg->min_valid_samples = 9;
    cfg->trim_fraction = 0.2f;
    cfg->outlier_mm = 80;
    cfg->min_consensus = 0.6f;
}

static void sort_u16(uint16_t *v, size_t n)
{
    /* Insertion sort: n <= 32, sem alocação, determinístico. */
    for (size_t i = 1; i < n; i++) {
        uint16_t key = v[i];
        size_t j = i;
        while (j > 0 && v[j - 1] > key) {
            v[j] = v[j - 1];
            j--;
        }
        v[j] = key;
    }
}

static float median_sorted(const uint16_t *v, size_t n)
{
    if (n % 2u) {
        return (float)v[n / 2u];
    }
    return ((float)v[n / 2u - 1u] + (float)v[n / 2u]) / 2.0f;
}

sp_burst_result_t sp_burst_process(const sp_burst_config_t *cfg,
                                   const uint16_t *samples, size_t n,
                                   uint16_t checksum_errors)
{
    sp_burst_result_t r;
    memset(&r, 0, sizeof(r));
    r.status = SP_SENSOR_TIMEOUT;

    if (!cfg || (!samples && n > 0)) {
        return r;
    }
    if (n > SP_BURST_MAX_SAMPLES) {
        n = SP_BURST_MAX_SAMPLES;
    }

    uint16_t buf[SP_BURST_MAX_SAMPLES];
    size_t m = 0;
    for (size_t i = 0; i < n; i++) {
        if (samples[i] >= cfg->min_valid_mm && samples[i] <= cfg->max_valid_mm) {
            buf[m++] = samples[i];
        }
    }
    r.in_range = (uint8_t)m;

    size_t min_valid = cfg->min_valid_samples ? cfg->min_valid_samples : 1u;
    if (m < min_valid) {
        size_t out_of_range = n - m;
        if (checksum_errors > 0 && checksum_errors >= n) {
            r.status = SP_SENSOR_CHECKSUM_ERROR;
        } else if (out_of_range > 0 && out_of_range >= m) {
            r.status = SP_SENSOR_OUT_OF_RANGE;
        } else {
            r.status = SP_SENSOR_TIMEOUT;
        }
        return r;
    }

    sort_u16(buf, m);
    r.median_mm = median_sorted(buf, m);

    /* Só as amostras próximas da mediana valem (o resto é reflexão, eco na
     * boia). Se forem poucas, a rajada está dividida entre ecos e a média
     * seria uma distância que não existe: a leitura não é confiável. */
    if (cfg->outlier_mm > 0) {
        uint16_t kept[SP_BURST_MAX_SAMPLES];
        size_t k = 0;
        for (size_t i = 0; i < m; i++) {
            float d = fabsf((float)buf[i] - r.median_mm);
            if (d <= (float)cfg->outlier_mm) {
                kept[k++] = buf[i];
            }
        }
        if (k < min_valid || (float)k < cfg->min_consensus * (float)m) {
            r.no_consensus = true;
            r.status = SP_SENSOR_OUT_OF_RANGE;
            return r;
        }
        memcpy(buf, kept, k * sizeof(buf[0]));
        m = k; /* continua ordenado */
    }

    /* Média aparada. */
    float trim = cfg->trim_fraction;
    if (trim < 0.0f) {
        trim = 0.0f;
    }
    if (trim > 0.49f) {
        trim = 0.49f;
    }
    size_t cut = (size_t)((float)m * trim);
    if (m - 2u * cut < 1u) {
        cut = (m - 1u) / 2u;
    }
    size_t lo = cut;
    size_t hi = m - cut; /* exclusivo */

    float sum = 0.0f;
    for (size_t i = lo; i < hi; i++) {
        sum += (float)buf[i];
    }
    size_t used = hi - lo;
    float mean = sum / (float)used;

    float var = 0.0f;
    for (size_t i = lo; i < hi; i++) {
        float d = (float)buf[i] - mean;
        var += d * d;
    }
    r.stddev_mm = used > 1u ? sqrtf(var / (float)(used - 1u)) : 0.0f;
    r.distance_mm = mean;
    r.used = (uint8_t)used;
    r.status = SP_SENSOR_OK;
    return r;
}
