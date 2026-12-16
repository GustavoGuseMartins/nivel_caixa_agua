#include "chip_temp.h"

#include "driver/temperature_sensor.h"
#include "esp_log.h"

static const char *TAG = "chip_temp";
static temperature_sensor_handle_t s_tsens;

esp_err_t chip_temp_init(void)
{
    /* Faixa de -10 a 80 °C: a de menor erro do sensor (< 1 °C) que cobre
     * uma caixa d'água ao sol. Fora dela a leitura continua, menos precisa. */
    const temperature_sensor_config_t cfg = TEMPERATURE_SENSOR_CONFIG_DEFAULT(-10, 80);
    esp_err_t err = temperature_sensor_install(&cfg, &s_tsens);
    if (err == ESP_OK) {
        err = temperature_sensor_enable(s_tsens);
    }
    if (err != ESP_OK) {
        ESP_LOGW(TAG, "sensor de temperatura indisponivel: %s", esp_err_to_name(err));
        if (s_tsens) {
            temperature_sensor_uninstall(s_tsens);
            s_tsens = NULL;
        }
    }
    return err;
}

bool chip_temp_read(float *out_c)
{
    return s_tsens && temperature_sensor_get_celsius(s_tsens, out_c) == ESP_OK;
}
