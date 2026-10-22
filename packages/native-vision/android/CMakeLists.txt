project(ThreeDVision)
cmake_minimum_required(VERSION 3.9.0)

set(PACKAGE_NAME ThreeDVision)
set(CMAKE_CXX_STANDARD 20)

add_library(${PACKAGE_NAME} SHARED
  src/main/cpp/cpp-adapter.cpp
)

# Nitrogen-generated bindings (JNI <-> C++ <-> JSI)
include(${CMAKE_SOURCE_DIR}/../nitrogen/generated/android/ThreeDVision+autolinking.cmake)

include_directories("src/main/cpp")

find_library(LOG_LIB log)
# HybridCameraOutputSpec (our ObjectDetectorOutput is a VisionCamera CameraOutput)
find_package(react-native-vision-camera REQUIRED)

target_link_libraries(
  ${PACKAGE_NAME}
  ${LOG_LIB}
  android
  react-native-vision-camera::VisionCamera
)
