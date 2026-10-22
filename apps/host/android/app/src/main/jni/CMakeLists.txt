# Host app native library (libappmodules.so).
# Adds the shared C++ math core + Turbo Module from packages/native-math.
cmake_minimum_required(VERSION 3.13)

project(appmodules)

include(${REACT_ANDROID_DIR}/cmake-utils/ReactNative-application.cmake)

# jni -> main -> src -> app -> android -> host -> apps -> repo root
set(THREED_MATH_DIR ${CMAKE_CURRENT_SOURCE_DIR}/../../../../../../../packages/native-math/cpp)

target_sources(${CMAKE_PROJECT_NAME} PRIVATE
  ${THREED_MATH_DIR}/core/ImageMath.cpp
  ${THREED_MATH_DIR}/core/ImageIO.cpp
  ${THREED_MATH_DIR}/core/Mask.cpp
  ${THREED_MATH_DIR}/core/Segmenter.cpp
  ${THREED_MATH_DIR}/core/Subject.cpp
  ${THREED_MATH_DIR}/core/Sha256.cpp
  ${THREED_MATH_DIR}/core/PhotoAnalyzer.cpp
  ${THREED_MATH_DIR}/module/NativeThreeDMath.cpp
)

target_include_directories(${CMAKE_PROJECT_NAME} PUBLIC
  ${THREED_MATH_DIR}/core
  ${THREED_MATH_DIR}/module
)

# Release builds: the analysis loops are hot, let the compiler vectorise them.
target_compile_options(${CMAKE_PROJECT_NAME} PRIVATE $<$<CONFIG:Release>:-O3>)
