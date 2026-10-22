#include "ImageMath.hpp"

#include <algorithm>
#include <bit>
#include <cmath>

namespace threed::math {

namespace {

inline uint8_t lumaOf(const uint8_t* p, int channels) {
  if (channels == 1) return p[0];
  // Rec.601 integer approximation: (77R + 150G + 29B) >> 8
  const int y = (77 * p[0] + 150 * p[1] + 29 * p[2]) >> 8;
  return static_cast<uint8_t>(y);
}

// Area-average resize of a luma image to exactly outW x outH.
LumaImage resizeArea(const LumaImage& in, int outW, int outH) {
  LumaImage out;
  out.width = outW;
  out.height = outH;
  out.pixels.resize(static_cast<size_t>(outW) * outH);
  const double sx = static_cast<double>(in.width) / outW;
  const double sy = static_cast<double>(in.height) / outH;
  for (int oy = 0; oy < outH; ++oy) {
    const int y0 = static_cast<int>(std::floor(oy * sy));
    const int y1 = std::max(y0 + 1, static_cast<int>(std::floor((oy + 1) * sy)));
    for (int ox = 0; ox < outW; ++ox) {
      const int x0 = static_cast<int>(std::floor(ox * sx));
      const int x1 = std::max(x0 + 1, static_cast<int>(std::floor((ox + 1) * sx)));
      uint64_t sum = 0;
      int count = 0;
      for (int y = y0; y < std::min(y1, in.height); ++y) {
        for (int x = x0; x < std::min(x1, in.width); ++x) {
          sum += in.at(x, y);
          ++count;
        }
      }
      out.pixels[static_cast<size_t>(oy) * outW + ox] =
          count ? static_cast<uint8_t>((sum + count / 2) / count) : 0;
    }
  }
  return out;
}

}  // namespace

LumaImage downsampleToLuma(const uint8_t* src, int width, int height, int stride, int channels,
                           int maxDim) {
  LumaImage out;
  if (!src || width <= 0 || height <= 0 || (channels != 1 && channels != 3 && channels != 4) ||
      stride < width * channels) {
    return out;
  }
  if (maxDim <= 0) maxDim = std::max(width, height);
  const int longest = std::max(width, height);
  // Integer block size keeps this a cheap, cache-friendly box filter.
  const int block = std::max(1, (longest + maxDim - 1) / maxDim);
  out.width = std::max(1, width / block);
  out.height = std::max(1, height / block);
  out.pixels.assign(static_cast<size_t>(out.width) * out.height, 0);
  const int area = block * block;
  for (int oy = 0; oy < out.height; ++oy) {
    for (int ox = 0; ox < out.width; ++ox) {
      uint32_t sum = 0;
      for (int dy = 0; dy < block; ++dy) {
        const uint8_t* row = src + static_cast<size_t>(oy * block + dy) * stride;
        for (int dx = 0; dx < block; ++dx) {
          sum += lumaOf(row + static_cast<size_t>(ox * block + dx) * channels, channels);
        }
      }
      out.pixels[static_cast<size_t>(oy) * out.width + ox] =
          static_cast<uint8_t>((sum + area / 2) / area);
    }
  }
  return out;
}

double laplacianVariance(const LumaImage& img) {
  if (img.width < 3 || img.height < 3) return 0.0;
  // Welford's online algorithm: numerically stable, single pass.
  double mean = 0.0, m2 = 0.0;
  uint64_t n = 0;
  for (int y = 1; y < img.height - 1; ++y) {
    for (int x = 1; x < img.width - 1; ++x) {
      const double lap = static_cast<double>(img.at(x - 1, y)) + img.at(x + 1, y) +
                         img.at(x, y - 1) + img.at(x, y + 1) - 4.0 * img.at(x, y);
      ++n;
      const double delta = lap - mean;
      mean += delta / static_cast<double>(n);
      m2 += delta * (lap - mean);
    }
  }
  return n > 1 ? m2 / static_cast<double>(n) : 0.0;
}

ExposureStats exposureStats(const LumaImage& img) {
  ExposureStats s;
  if (img.empty()) return s;
  uint64_t sum = 0, high = 0, low = 0;
  for (uint8_t v : img.pixels) {
    sum += v;
    if (v >= 250) ++high;
    if (v <= 5) ++low;
  }
  const double n = static_cast<double>(img.pixels.size());
  s.meanLuma = static_cast<double>(sum) / n;
  s.clippedHighlights = static_cast<double>(high) / n;
  s.clippedShadows = static_cast<double>(low) / n;
  return s;
}

double contrastStdDev(const LumaImage& img) {
  if (img.empty()) return 0.0;
  double mean = 0.0, m2 = 0.0;
  uint64_t n = 0;
  for (uint8_t v : img.pixels) {
    ++n;
    const double delta = v - mean;
    mean += delta / static_cast<double>(n);
    m2 += delta * (v - mean);
  }
  return std::sqrt(m2 / static_cast<double>(n));
}

uint64_t differenceHash(const LumaImage& img) {
  if (img.empty()) return 0;
  const LumaImage small = resizeArea(img, 9, 8);
  uint64_t hash = 0;
  int bit = 63;
  for (int y = 0; y < 8; ++y) {
    for (int x = 0; x < 8; ++x) {
      if (small.at(x, y) > small.at(x + 1, y)) hash |= (uint64_t{1} << bit);
      --bit;
    }
  }
  return hash;
}

int hammingDistance(uint64_t a, uint64_t b) { return std::popcount(a ^ b); }

void assess(PhotoMetrics& m, const Thresholds& t) {
  // Each factor is normalised to 0..1, then the weakest one dominates.
  const auto clamp01 = [](double v) { return std::clamp(v, 0.0, 1.0); };
  const double sharp = clamp01(m.sharpness / (t.minSharpness * 2.0));
  const double mean = m.exposure.meanLuma;
  double expo = 1.0;
  if (mean < t.minMeanLuma) expo = mean / t.minMeanLuma;
  else if (mean > t.maxMeanLuma) expo = (255.0 - mean) / (255.0 - t.maxMeanLuma);
  expo = clamp01(expo) * clamp01(1.0 - m.exposure.clippedHighlights / (t.maxClippedHighlights * 2.0));
  const double contrast = clamp01(m.contrast / (t.minContrastStdDev * 2.0));
  // 60% weakest factor + 40% average: one bad factor ruins a photo for photogrammetry.
  m.quality = clamp01(std::min({sharp, expo, contrast}) * 0.6 + (sharp + expo + contrast) / 3.0 * 0.4);

  // Order matters: report the issue the user can fix first.
  if (m.width <= 0 || m.height <= 0) m.issue = PhotoIssue::Unreadable;
  else if (mean < t.minMeanLuma || m.exposure.clippedShadows > t.maxClippedShadows) m.issue = PhotoIssue::TooDark;
  else if (mean > t.maxMeanLuma || m.exposure.clippedHighlights > t.maxClippedHighlights) m.issue = PhotoIssue::Overexposed;
  else if (m.sharpness < t.minSharpness) m.issue = PhotoIssue::Blurry;
  else if (m.contrast < t.minContrastStdDev) m.issue = PhotoIssue::LowContrast;
  else m.issue = PhotoIssue::Ok;
  if (m.issue == PhotoIssue::Unreadable) m.quality = 0.0;
}

PhotoMetrics analyzeBuffer(const uint8_t* src, int width, int height, int stride, int channels,
                           int maxDim, const Thresholds& t) {
  PhotoMetrics m;
  const LumaImage img = downsampleToLuma(src, width, height, stride, channels, maxDim);
  if (img.empty()) {
    assess(m, t);
    return m;
  }
  m.width = width;
  m.height = height;
  m.sharpness = laplacianVariance(img);
  m.exposure = exposureStats(img);
  m.contrast = contrastStdDev(img);
  m.hash = differenceHash(img);
  assess(m, t);
  return m;
}

ShotComparison compareShots(uint64_t previous, uint64_t next, int tooSimilarMax, int tooFarMin) {
  ShotComparison c;
  c.distance = hammingDistance(previous, next);
  if (c.distance <= tooSimilarMax) c.advice = OverlapAdvice::TooSimilar;
  else if (c.distance >= tooFarMin) c.advice = OverlapAdvice::TooFar;
  else c.advice = OverlapAdvice::Good;
  return c;
}

ShotComparison compareShots(const std::string& previousHex, const std::string& nextHex) {
  uint64_t a = 0, b = 0;
  if (!fromHex(previousHex, a) || !fromHex(nextHex, b)) return ShotComparison{};
  return compareShots(a, b);
}

std::string toHex(uint64_t value) {
  static const char* digits = "0123456789abcdef";
  std::string out(16, '0');
  for (int i = 15; i >= 0; --i) {
    out[static_cast<size_t>(i)] = digits[value & 0xF];
    value >>= 4;
  }
  return out;
}

bool fromHex(const std::string& hex, uint64_t& out) {
  if (hex.size() != 16) return false;
  uint64_t v = 0;
  for (char ch : hex) {
    v <<= 4;
    if (ch >= '0' && ch <= '9') v |= static_cast<uint64_t>(ch - '0');
    else if (ch >= 'a' && ch <= 'f') v |= static_cast<uint64_t>(ch - 'a' + 10);
    else if (ch >= 'A' && ch <= 'F') v |= static_cast<uint64_t>(ch - 'A' + 10);
    else return false;
  }
  out = v;
  return true;
}

const char* issueName(PhotoIssue issue) {
  switch (issue) {
    case PhotoIssue::Ok: return "ok";
    case PhotoIssue::Blurry: return "blurry";
    case PhotoIssue::TooDark: return "too-dark";
    case PhotoIssue::Overexposed: return "overexposed";
    case PhotoIssue::LowContrast: return "low-contrast";
    case PhotoIssue::Unreadable: return "unreadable";
  }
  return "unreadable";
}

const char* adviceName(OverlapAdvice advice) {
  switch (advice) {
    case OverlapAdvice::TooSimilar: return "too-similar";
    case OverlapAdvice::Good: return "good";
    case OverlapAdvice::TooFar: return "too-far";
    case OverlapAdvice::Invalid: return "invalid";
  }
  return "invalid";
}

}  // namespace threed::math
