idf_component_register(
    SRCS "src/storage.c"
    INCLUDE_DIRS "include"
    REQUIRES app_core
    PRIV_REQUIRES nvs_flash esp_hw_support bootloader_support log
)
