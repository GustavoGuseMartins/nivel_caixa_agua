# Testes em host do núcleo portátil do firmware (sem ESP-IDF).
#
#   cmake -S firmware/test/host -B build/host-tests
#   cmake --build build/host-tests
#   ctest --test-dir build/host-tests --output-on-failure
cmake_minimum_required(VERSION 3.16)
project(firmware_host_tests C)

set(CMAKE_C_STANDARD 99)
set(CMAKE_C_STANDARD_REQUIRED ON)
add_compile_options(-Wall -Wextra -Werror -Wshadow -Wdouble-promotion -fsanitize=address,undefined)
add_link_options(-fsanitize=address,undefined)

# cJSON: cópia do mesmo cJSON embutido no componente `json` do ESP-IDF
# (third_party/cjson, licença MIT), para os testes não dependerem de rede.
add_library(cjson STATIC third_party/cjson/cJSON.c)
target_include_directories(cjson PUBLIC third_party/cjson)
target_compile_options(cjson PRIVATE -w)

set(COMPONENTS ${CMAKE_CURRENT_LIST_DIR}/../../components)
add_subdirectory(${COMPONENTS}/signal_processing signal_processing)
add_subdirectory(${COMPONENTS}/a02yyuw a02yyuw)
add_subdirectory(${COMPONENTS}/app_core app_core)

enable_testing()

function(host_test name)
    add_executable(${name} ${name}.c)
    target_link_libraries(${name} PRIVATE ${ARGN} m)
    # Os testes usam double de propósito nas comparações.
    target_compile_options(${name} PRIVATE -Wno-double-promotion)
    add_test(NAME ${name} COMMAND ${name})
endfunction()

host_test(test_a02yyuw_parser a02yyuw_parser)
host_test(test_burst signal_processing)
host_test(test_temporal signal_processing)
host_test(test_level signal_processing)
host_test(test_event signal_processing)
host_test(test_app_core app_core)
host_test(test_prov_fsm app_core)
