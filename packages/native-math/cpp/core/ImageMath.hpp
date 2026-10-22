// ThreeD native math core — platform-independent C++17.
//
// Everything in this header is pure computation on byte buffers. It has no
// React Native, JSI, Android or iOS dependency, so it is compiled three ways:
//   1. into the iOS app (CocoaPod `ThreeDMath`),
//   2. into the Android app (CMake, via the host's jni/CMakeLists.txt),
//   3. into a desktop test binary (`pnpm test:native`).
#pragma once

#include <cstdint>
#include <string>
#include <vector>

namespace threed::math {

/// 8-bit single-channel (luma) image, tightly packed (stride == width).
struct LumaImage {
  int width = 0;
  int height = 0;
  std::vector<uint8_t> pixels;

  uint8_t at(int x, int y) const { return pixels[static_cast<size_t>(y) * width + x]; }
  bool empty() const { return width <= 0 || height <= 0 || pixels.empty(); }
};

struct ExposureStats {
  double meanLuma = 0.0;          // 0..255
  double clippedHighlights = 0.0; // fraction of pixels >= 250
  double clippedShadows = 0.0;    // fraction of pixels <= 5
};

enum class PhotoIssue { Ok, Blurry, TooDark, Overexposed, LowContrast, Unreadable };

struct Thresholds {
  double minSharpness = 60.0;        // variance of Laplacian at <= 640px
  double minMeanLuma = 45.0;
  double maxMeanLuma = 215.0;
  double maxClippedHighlights = 0.12;
  double maxClippedShadows = 0.35;
  double minContrastStdDev = 12.0;   // flat images defeat feature matching
};

struct PhotoMetrics {
  int width = 0;   // original decoded size
  int height = 0;
  double sharpness = 0.0;
  ExposureStats exposure;
  double contrast = 0.0;  // std-dev of luma
  uint64_t hash = 0;      // 64-bit dHash of the downsampled image
  double quality = 0.0;   // 0..1 combined score
  PhotoIssue issue = PhotoIssue::Unreadable;
};

enum class OverlapAdvice { TooSimilar, Good, TooFar, Invalid };

struct ShotComparison {
  int distance = -1;  // Hamming distance 0..64, -1 when a hash is invalid
  OverlapAdvice advice = OverlapAdvice::Invalid;
};

/// Area-average downsample of an interleaved 8-bit buffer into luma so that the
/// longest side is <= maxDim (never upsamples). `channels` is 1, 3 or 4
/// (RGB/RGBA use Rec.601 weights). `stride` is bytes per row.
LumaImage downsampleToLuma(const uint8_t* src, int width, int height, int stride, int channels,
                           int maxDim);

/// Variance of the 4-neighbour Laplacian — the classic focus measure.
double laplacianVariance(const LumaImage& img);

ExposureStats exposureStats(const LumaImage& img);

/// Standard deviation of luma (global contrast).
double contrastStdDev(const LumaImage& img);

/// 64-bit difference hash: resize to 9x8 (area average) and compare neighbours.
uint64_t differenceHash(const LumaImage& img);

int hammingDistance(uint64_t a, uint64_t b);

/// Combines metrics into a single issue + 0..1 quality score.
void assess(PhotoMetrics& m, const Thresholds& t = Thresholds{});

/// Full pipeline for an already-decoded buffer.
PhotoMetrics analyzeBuffer(const uint8_t* src, int width, int height, int stride, int channels,
                           int maxDim, const Thresholds& t = Thresholds{});

/// Overlap advice between two consecutive shots of a photogrammetry capture.
/// Photogrammetry wants ~60-80% overlap: identical frames add nothing and
/// frames that changed too much cannot be matched.
ShotComparison compareShots(uint64_t previous, uint64_t next, int tooSimilarMax = 3,
                            int tooFarMin = 30);
ShotComparison compareShots(const std::string& previousHex, const std::string& nextHex);

std::string toHex(uint64_t value);
bool fromHex(const std::string& hex, uint64_t& out);

const char* issueName(PhotoIssue issue);
const char* adviceName(OverlapAdvice advice);

}  // namespace threed::math
