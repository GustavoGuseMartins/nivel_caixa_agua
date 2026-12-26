idf_component_register(
    SRCS "src/ota.c"
    INCLUDE_DIRS "include"
    PRIV_REQUIRES app_core app_update nvs_flash esp_http_client esp_timer mbedtls json log
)
