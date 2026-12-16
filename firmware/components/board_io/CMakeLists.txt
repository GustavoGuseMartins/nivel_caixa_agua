idf_component_register(
    SRCS "src/led.c" "src/button.c"
    INCLUDE_DIRS "include"
    REQUIRES app_core
    PRIV_REQUIRES esp_driver_gpio esp_timer esp_hw_support log
)
