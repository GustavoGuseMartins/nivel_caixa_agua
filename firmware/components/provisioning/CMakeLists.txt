idf_component_register(
    SRCS "src/provisioning.c"
    INCLUDE_DIRS "include"
    REQUIRES signal_processing
    PRIV_REQUIRES app_core connectivity storage wifi_provisioning protocomm esp_timer esp_hw_support json log
)
