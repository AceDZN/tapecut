cmake_minimum_required(VERSION 3.22.1)
project(appmodules LANGUAGES C CXX)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

get_filename_component(TAPECUT_ROOT "${CMAKE_CURRENT_SOURCE_DIR}/../../../../../.." ABSOLUTE)
set(ENGINE "${TAPECUT_ROOT}/packages/native-audio")
find_package(oboe REQUIRED CONFIG)
add_library(tapecut_audio SHARED
    audio/tapecut_jni.cpp
    audio/pcm_source.cpp
    audio/mp3_source.cpp
    "${ENGINE}/src/tapecut_renderer.cpp"
    "${ENGINE}/src/tapecut_resample.cpp"
)
target_compile_features(tapecut_audio PRIVATE cxx_std_17)
target_include_directories(tapecut_audio PRIVATE "${ENGINE}/include")
target_link_libraries(tapecut_audio oboe::oboe)

add_subdirectory("${ENGINE}/mp3" "${CMAKE_CURRENT_BINARY_DIR}/tapecut_mp3")
