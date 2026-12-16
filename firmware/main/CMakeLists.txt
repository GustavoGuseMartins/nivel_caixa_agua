idf_component_register(
    SRCS "main.c"
    INCLUDE_DIRS "."
    PRIV_REQUIRES a02yyuw signal_processing app_update esp_timer log
)
