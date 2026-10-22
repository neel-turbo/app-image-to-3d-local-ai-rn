# Desktop build of the platform-independent math core + its tests.
# (Android builds the same sources through apps/host/android/app/src/main/jni,
#  iOS through ThreeDMath.podspec.)
cmake_minimum_required(VERSION 3.16)
project(threed_native_math CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
if (NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif ()

option(THREED_BUILD_TESTS "Build native unit tests" ON)

add_library(threed_math_core STATIC
  cpp/core/ImageMath.cpp
  cpp/core/ImageIO.cpp
  cpp/core/Mask.cpp
  cpp/core/Segmenter.cpp
  cpp/core/Subject.cpp
  cpp/core/Sha256.cpp
  cpp/core/PhotoAnalyzer.cpp
)
target_include_directories(threed_math_core PUBLIC cpp/core)
find_package(Threads REQUIRED)
target_link_libraries(threed_math_core PUBLIC Threads::Threads)
if (CMAKE_CXX_COMPILER_ID MATCHES "Clang|GNU")
  target_compile_options(threed_math_core PRIVATE -Wall -Wextra)
endif ()

if (THREED_BUILD_TESTS)
  enable_testing()
  add_executable(threed_math_tests cpp/tests/ImageMathTests.cpp cpp/tests/SubjectTests.cpp)
  target_link_libraries(threed_math_tests PRIVATE threed_math_core)
  target_compile_definitions(threed_math_tests PRIVATE
    FIXTURES_DIR="${CMAKE_CURRENT_SOURCE_DIR}/cpp/tests/fixtures")
  add_test(NAME threed_math_tests COMMAND threed_math_tests)
endif ()
