// Pure C++ Turbo Native Module: one implementation for iOS and Android.
// Generated glue comes from packages/native-math/specs/NativeThreeDMath.ts.
#pragma once

#if __has_include(<ReactCodegen/ThreeDMathSpecsJSI.h>)  // CocoaPods (iOS)
#include <ReactCodegen/ThreeDMathSpecsJSI.h>
#elif __has_include(<ThreeDMathSpecsJSI.h>)  // CMake (Android)
#include <ThreeDMathSpecsJSI.h>
#else
#include "ThreeDMathSpecsJSI.h"
#endif

#include <memory>
#include <string>

#include "../core/PhotoAnalyzer.hpp"
#include "../core/Subject.hpp"

namespace facebook::react {

// Concrete C++ types for the codegen'd JS object types.
using ThreeDPhotoMetrics = NativeThreeDMathPhotoMetrics<double, double, double, double, double, double, double,
                                                        std::string, double, std::string>;
template <>
struct Bridging<ThreeDPhotoMetrics> : NativeThreeDMathPhotoMetricsBridging<ThreeDPhotoMetrics> {};

using ThreeDShotComparison = NativeThreeDMathShotComparison<double, std::string>;
template <>
struct Bridging<ThreeDShotComparison> : NativeThreeDMathShotComparisonBridging<ThreeDShotComparison> {};

using ThreeDSubjectResult =
    NativeThreeDMathSubjectResult<bool, std::string, double, double, double, double, double, double, double, bool, bool,
                                  bool, bool, double, double, std::string, std::string, double, std::string>;
template <>
struct Bridging<ThreeDSubjectResult> : NativeThreeDMathSubjectResultBridging<ThreeDSubjectResult> {};

class NativeThreeDMath : public NativeThreeDMathCxxSpec<NativeThreeDMath> {
 public:
  explicit NativeThreeDMath(std::shared_ptr<CallInvoker> jsInvoker);

  /// Decodes + analyses on a background thread; never blocks the JS thread.
  AsyncPromise<ThreeDPhotoMetrics> analyzePhoto(jsi::Runtime& rt, std::string path, double maxDimension);

  /// Synchronous — comparing two 64-bit hashes takes nanoseconds.
  ThreeDShotComparison compareShots(jsi::Runtime& rt, std::string previousHash, std::string nextHash);

  AsyncPromise<std::string> sha256File(jsi::Runtime& rt, std::string path);

  /// Subject mask refinement + framing stats + cut-outs, on the background thread.
  /// `options` is read on the JS thread (see SubjectOptions in the spec).
  AsyncPromise<ThreeDSubjectResult> processSubject(jsi::Runtime& rt, std::string photoPath, jsi::Object options);

  std::string coreVersion(jsi::Runtime& rt);

  /// Converts core metrics into the JS-facing struct (exposed for tests).
  static ThreeDPhotoMetrics toJsMetrics(const threed::math::PhotoMetrics& m);
  static ThreeDSubjectResult toJsSubject(const threed::math::SubjectResult& r);

 private:
  static threed::math::SerialWorkQueue& workQueue();
};

}  // namespace facebook::react
