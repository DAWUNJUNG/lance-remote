cmake_minimum_required(VERSION 3.22)
project(phone_host C)

# The same Mbed TLS and the same small configuration as tailrtc/scripts/build_mbedtls_min.sh.
include(FetchContent)
set(ENABLE_TESTING OFF CACHE BOOL "" FORCE)
set(ENABLE_PROGRAMS OFF CACHE BOOL "" FORCE)
set(MBEDTLS_FATAL_WARNINGS OFF CACHE BOOL "" FORCE)
set(TAILRTC ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../tailrtc)
set(MBEDTLS_CONFIG_FILE ${TAILRTC}/third_party/mbedtls_tailrtc_config.h CACHE FILEPATH "" FORCE)
add_compile_options(-Oz -ffunction-sections -fdata-sections -fvisibility=hidden)
add_compile_definitions(TAILRTC_DTLS_SERVER_ONLY=1)
FetchContent_Declare(mbedtls
    URL https://github.com/Mbed-TLS/mbedtls/releases/download/mbedtls-3.6.8/mbedtls-3.6.8.tar.bz2
    URL_HASH SHA256=bc54b818e87f49c0b3281dd85d24adaede0e63b4e822e3fbd49c005a38b9595b
    EXCLUDE_FROM_ALL)
FetchContent_MakeAvailable(mbedtls)

set(TAILRTC_BUILD_TESTS OFF CACHE BOOL "" FORCE)
set(TAILRTC_DTLS_SERVER_ONLY ON CACHE BOOL "" FORCE)
add_subdirectory(${TAILRTC} tailrtc EXCLUDE_FROM_ALL)

add_library(phonehost SHARED rtc_jni.c)
target_compile_options(phonehost PRIVATE -Wall -Wextra -Werror)
target_link_libraries(phonehost PRIVATE tailrtc)
target_link_options(phonehost PRIVATE -Wl,--gc-sections -Wl,--exclude-libs,ALL)
