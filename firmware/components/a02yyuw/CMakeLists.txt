# O parser é portátil (testes em host); o driver UART só existe no ESP-IDF.
if(ESP_PLATFORM)
    idf_component_register(
        SRCS "src/a02yyuw_parser.c" "src/a02yyuw.c"
        INCLUDE_DIRS "include"
        REQUIRES esp_driver_uart esp_driver_gpio
        PRIV_REQUIRES esp_timer log
    )
else()
    add_library(a02yyuw_parser STATIC src/a02yyuw_parser.c)
    target_include_directories(a02yyuw_parser PUBLIC include)
endif()
