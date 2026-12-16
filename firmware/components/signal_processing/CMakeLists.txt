# Componente portátil: compila como componente ESP-IDF ou como biblioteca
# CMake comum (testes em host / outras plataformas).
set(SP_SRCS
    "src/sp_burst.c"
    "src/sp_temporal.c"
    "src/sp_level.c"
    "src/sp_event.c"
)

if(ESP_PLATFORM)
    idf_component_register(SRCS ${SP_SRCS} INCLUDE_DIRS "include")
else()
    add_library(signal_processing STATIC ${SP_SRCS})
    target_include_directories(signal_processing PUBLIC include)
    target_link_libraries(signal_processing PUBLIC m)
endif()
