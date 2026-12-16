idf_component_register(
    SRCS "src/net.c" "src/cloud.c" "src/claim.c" "src/coredump_upload.c"
    INCLUDE_DIRS "include"
    REQUIRES storage
    PRIV_REQUIRES app_core esp_wifi esp_netif esp_event esp_timer esp_hw_support
                  mqtt esp_http_client mbedtls json log espcoredump spi_flash
)
