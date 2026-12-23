#include "NativeThreeDMath.h"

#include <algorithm>
#include <cmath>

#include "../core/Sha256.hpp"

namespace facebook::react {

namespace {
constexpr const char* kCoreVersion = "threed-math/1.1.0";

double numberOr(jsi::Runtime& rt, const jsi::Object& o, const char* key, double fallback) {
  const jsi::Value v = o.getProperty(rt, key);
  return v.isNumber() && std::isfinite(v.asNumber()) ? v.asNumber() : fallback;
}

/// JS numbers can be NaN or huge, and casting those to int is undefined: clamp first.
int clampedInt(double value, int low, int high) {
  return std::isfinite(value) ? static_cast<int>(std::clamp(value, static_cast<double>(low), static_cast<double>(high))) : low;
}

std::string stringOr(jsi::Runtime& rt, const jsi::Object& o, const char* key, const std::string& fallback = "") {
  const jsi::Value v = o.getProperty(rt, key);
  return v.isString() ? v.asString(rt).utf8(rt) : fallback;
}
}

NativeThreeDMath::NativeThreeDMath(std::shared_ptr<CallInvoker> jsInvoker)
    : NativeThreeDMathCxxSpec(std::move(jsInvoker)) {}

threed::math::SerialWorkQueue& NativeThreeDMath::workQueue() {
  // One worker for the whole process: photo decodes are memory-heavy (a 12 MP
  // luma buffer is ~12 MB), so we never run them in parallel.
  static threed::math::SerialWorkQueue queue;
  return queue;
}

ThreeDPhotoMetrics NativeThreeDMath::toJsMetrics(const threed::math::PhotoMetrics& m) {
  ThreeDPhotoMetrics out;
  out.width = m.width;
  out.height = m.height;
  out.sharpness = m.sharpness;
  out.meanLuma = m.exposure.meanLuma;
  out.clippedHighlights = m.exposure.clippedHighlights;
  out.clippedShadows = m.exposure.clippedShadows;
  out.contrast = m.contrast;
  out.hash = threed::math::toHex(m.hash);
  out.quality = m.quality;
  out.issue = threed::math::issueName(m.issue);
  return out;
}

AsyncPromise<ThreeDPhotoMetrics> NativeThreeDMath::analyzePhoto(jsi::Runtime& rt, std::string path,
                                                                double maxDimension) {
  AsyncPromise<ThreeDPhotoMetrics> promise(rt, jsInvoker_);
  const int maxDim = clampedInt(maxDimension, 64, 2048);
  workQueue().enqueue([promise, path = std::move(path), maxDim]() mutable {
    // Unreadable files resolve with issue == "unreadable" so the UI can coach
    // the user instead of handling an exception.
    promise.resolve(toJsMetrics(threed::math::analyzePhotoFile(path, maxDim)));
  });
  return promise;
}

ThreeDShotComparison NativeThreeDMath::compareShots(jsi::Runtime& /*rt*/, std::string previousHash,
                                                   std::string nextHash) {
  const auto c = threed::math::compareShots(previousHash, nextHash);
  ThreeDShotComparison out;
  out.distance = c.distance;
  out.advice = threed::math::adviceName(c.advice);
  return out;
}

AsyncPromise<std::string> NativeThreeDMath::sha256File(jsi::Runtime& rt, std::string path) {
  AsyncPromise<std::string> promise(rt, jsInvoker_);
  workQueue().enqueue([promise, path = std::move(path)]() mutable {
    const auto digest = threed::math::sha256File(threed::math::normalizeFilePath(path));
    if (digest) {
      promise.resolve(*digest);
    } else {
      promise.reject(Error("sha256File: cannot read " + path));
    }
  });
  return promise;
}

ThreeDSubjectResult NativeThreeDMath::toJsSubject(const threed::math::SubjectResult& r) {
  ThreeDSubjectResult out;
  out.found = r.found;
  out.source = r.source;
  out.areaFraction = r.stats.areaFraction;
  out.x = r.stats.box.x;
  out.y = r.stats.box.y;
  out.width = r.stats.box.width;
  out.height = r.stats.box.height;
  out.centerX = r.stats.centerX;
  out.centerY = r.stats.centerY;
  out.touchesLeft = r.stats.touchesLeft;
  out.touchesRight = r.stats.touchesRight;
  out.touchesTop = r.stats.touchesTop;
  out.touchesBottom = r.stats.touchesBottom;
  out.components = r.stats.components;
  out.orientation = r.orientation;
  out.previewPath = r.previewPath;
  out.aiPath = r.aiPath;
  out.ms = r.ms;
  out.error = r.error;
  return out;
}

AsyncPromise<ThreeDSubjectResult> NativeThreeDMath::processSubject(jsi::Runtime& rt, std::string photoPath,
                                                                  jsi::Object options) {
  AsyncPromise<ThreeDSubjectResult> promise(rt, jsInvoker_);
  threed::math::SubjectOptions o;
  o.maskPath = threed::math::normalizeFilePath(stringOr(rt, options, "maskPath"));
  o.hint = threed::math::Box{numberOr(rt, options, "hintX", 0), numberOr(rt, options, "hintY", 0),
                             numberOr(rt, options, "hintWidth", 0), numberOr(rt, options, "hintHeight", 0)};
  const jsi::Value upright = options.getProperty(rt, "hintUpright");
  o.hintUpright = upright.isBool() ? upright.getBool() : true;
  o.previewPath = stringOr(rt, options, "previewPath");
  o.previewMaxSide = clampedInt(numberOr(rt, options, "previewMaxSide", 512), 64, 2048);
  o.aiPath = stringOr(rt, options, "aiPath");
  o.aiSize = clampedInt(numberOr(rt, options, "aiSize", 1024), 256, 2048);
  o.padding = std::clamp(numberOr(rt, options, "padding", 0.12), 0.0, 1.0);
  workQueue().enqueue([promise, photoPath = std::move(photoPath), o = std::move(o)]() mutable {
    promise.resolve(toJsSubject(threed::math::processSubjectFile(photoPath, o)));
  });
  return promise;
}

std::string NativeThreeDMath::coreVersion(jsi::Runtime& /*rt*/) { return kCoreVersion; }

}  // namespace facebook::react
