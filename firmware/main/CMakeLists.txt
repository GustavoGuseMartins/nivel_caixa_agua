idf_component_register(
    SRCS "main.c" "app.c" "measure.c" "bench.c" "chip_temp.c"
    INCLUDE_DIRS "."
    PRIV_REQUIRES a02yyuw signal_processing app_core board_io storage connectivity
                  ota provisioning app_update esp_timer esp_wifi esp_system
                  esp_hw_support esp_driver_tsens json log
)
