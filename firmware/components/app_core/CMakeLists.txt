# Lógica de aplicação portátil (sem ESP-IDF): botão, agendamento de envio,
# backoff, telemetria JSON, config remota e versões. Testada em host.
set(APP_CORE_SRCS
    "src/backoff.c"
    "src/button_fsm.c"
    "src/report_sched.c"
    "src/telemetry.c"
    "src/semver.c"
    "src/dev_config.c"
    "src/recovery.c"
    "src/prov_fsm.c"
)

if(ESP_PLATFORM)
    idf_component_register(
        SRCS ${APP_CORE_SRCS}
        INCLUDE_DIRS "include"
        REQUIRES signal_processing
        PRIV_REQUIRES json
    )
else()
    add_library(app_core STATIC ${APP_CORE_SRCS})
    target_include_directories(app_core PUBLIC include)
    # cJSON é fornecido pelo projeto de testes (FetchContent).
    target_link_libraries(app_core PUBLIC signal_processing PRIVATE cjson)
endif()
