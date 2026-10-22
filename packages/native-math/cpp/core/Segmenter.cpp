#include "Segmenter.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <numeric>

namespace threed::math {

namespace {

using Feat = std::array<float, 3>;

const std::array<float, 256>& linearLut() {
  static const std::array<float, 256> lut = [] {
    std::array<float, 256> t{};
    for (int i = 0; i < 256; ++i) {
      const double c = i / 255.0;
      t[static_cast<size_t>(i)] = static_cast<float>(c <= 0.04045 ? c / 12.92 : std::pow((c + 0.055) / 1.055, 2.4));
    }
    return t;
  }();
  return lut;
}

// CIE Lab with lightness down-weighted: shadows under the object change L far
// more than a/b, and should not decide foreground vs background alone.
Feat toFeature(const uint8_t* p) {
  const auto& lut = linearLut();
  const double r = lut[p[0]], g = lut[p[1]], b = lut[p[2]];
  const double X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const double Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const double Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  auto f = [](double t) { return t > 0.008856 ? std::cbrt(t) : 7.787 * t + 16.0 / 116.0; };
  const double fx = f(X), fy = f(Y), fz = f(Z);
  return {static_cast<float>(0.6 * (116 * fy - 16)), static_cast<float>(500 * (fx - fy)), static_cast<float>(200 * (fy - fz))};
}

float dist2(const Feat& a, const Feat& b) {
  const float d0 = a[0] - b[0], d1 = a[1] - b[1], d2 = a[2] - b[2];
  return d0 * d0 + d1 * d1 + d2 * d2;
}

std::vector<Feat> kmeans(const std::vector<Feat>& samples, int k, int iterations = 8) {
  std::vector<Feat> centers;
  if (samples.empty()) return centers;
  k = std::min<int>(k, static_cast<int>(samples.size()));
  // Deterministic init: evenly spaced along lightness.
  std::vector<size_t> order(samples.size());
  std::iota(order.begin(), order.end(), size_t{0});
  std::sort(order.begin(), order.end(), [&](size_t a, size_t b) { return samples[a][0] < samples[b][0]; });
  for (int i = 0; i < k; ++i) centers.push_back(samples[order[(order.size() - 1) * (2 * i + 1) / (2 * k)]]);
  std::vector<std::array<double, 4>> acc(static_cast<size_t>(k));
  for (int it = 0; it < iterations; ++it) {
    for (auto& a : acc) a = {0, 0, 0, 0};
    for (const auto& s : samples) {
      size_t best = 0;
      float bd = dist2(s, centers[0]);
      for (size_t c = 1; c < centers.size(); ++c) {
        const float d = dist2(s, centers[c]);
        if (d < bd) bd = d, best = c;
      }
      acc[best][0] += s[0], acc[best][1] += s[1], acc[best][2] += s[2], acc[best][3] += 1;
    }
    for (size_t c = 0; c < centers.size(); ++c)
      if (acc[c][3] > 0)
        centers[c] = {static_cast<float>(acc[c][0] / acc[c][3]), static_cast<float>(acc[c][1] / acc[c][3]),
                      static_cast<float>(acc[c][2] / acc[c][3])};
  }
  return centers;
}

float minDist2(const Feat& p, const std::vector<Feat>& centers) {
  float best = 1e30f;
  for (const auto& c : centers) best = std::min(best, dist2(p, c));
  return best;
}

int otsu(const std::vector<uint8_t>& values) {
  std::array<double, 256> hist{};
  for (uint8_t v : values) hist[v] += 1;
  const double total = static_cast<double>(values.size());
  double sumAll = 0;
  for (int i = 0; i < 256; ++i) sumAll += i * hist[static_cast<size_t>(i)];
  double wB = 0, sumB = 0, best = -1;
  int threshold = 128;
  for (int t = 0; t < 256; ++t) {
    wB += hist[static_cast<size_t>(t)];
    if (wB == 0) continue;
    const double wF = total - wB;
    if (wF == 0) break;
    sumB += t * hist[static_cast<size_t>(t)];
    const double mB = sumB / wB, mF = (sumAll - sumB) / wF;
    const double between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) best = between, threshold = t + 1;
  }
  return threshold;
}

template <typename Pred>
std::vector<Feat> collect(const std::vector<Feat>& feats, int w, int h, Pred inside, size_t maxSamples = 3000) {
  std::vector<size_t> idx;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x)
      if (inside(x, y)) idx.push_back(static_cast<size_t>(y) * w + x);
  std::vector<Feat> out;
  const size_t step = std::max<size_t>(1, idx.size() / maxSamples);
  for (size_t i = 0; i < idx.size(); i += step) out.push_back(feats[idx[i]]);
  return out;
}

}  // namespace

Image8 segmentClassic(const Image8& rgb, const ClassicSegmentOptions& o) {
  const int w = rgb.width, h = rgb.height;
  Image8 mask = Image8::make(std::max(0, w), std::max(0, h), 1);
  if (rgb.empty() || rgb.channels < 3 || w < 16 || h < 16) return mask;

  std::vector<Feat> feats(static_cast<size_t>(w) * h);
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) feats[static_cast<size_t>(y) * w + x] = toFeature(rgb.at(x, y));

  const bool hasHint = o.hint.valid();
  const int band = std::max(2, static_cast<int>(std::lround(o.borderBand * std::min(w, h))));
  auto inBand = [&](int x, int y) { return x < band || y < band || x >= w - band || y >= h - band; };
  auto inBox = [&](int x, int y, double bx, double by, double bw, double bh) {
    const double nx = (x + 0.5) / w, ny = (y + 0.5) / h;
    return nx >= bx && nx <= bx + bw && ny >= by && ny <= by + bh;
  };
  const Box& hb = o.hint;
  auto insideHintExpanded = [&](int x, int y) {
    return hasHint && inBox(x, y, hb.x - 0.05, hb.y - 0.05, hb.width + 0.1, hb.height + 0.1);
  };

  std::vector<Feat> bgSamples = collect(feats, w, h, [&](int x, int y) { return inBand(x, y) && !insideHintExpanded(x, y); });
  std::vector<Feat> fgSamples = collect(feats, w, h, [&](int x, int y) {
    return hasHint ? inBox(x, y, hb.x + hb.width * 0.25, hb.y + hb.height * 0.25, hb.width * 0.5, hb.height * 0.5)
                   : inBox(x, y, 0.38, 0.36, 0.24, 0.28);
  });
  if (bgSamples.size() < 16 || fgSamples.size() < 16) return mask;

  const double cx = hasHint ? hb.cx() : 0.5, cy = hasHint ? hb.cy() : 0.5;
  const double sigma = hasHint ? 0.6 * std::max(hb.width, hb.height) + 0.1 : 0.38;
  std::vector<uint8_t> score(feats.size());
  Image8 bin = Image8::make(w, h, 1);

  for (int round = 0; round < 2; ++round) {
    const auto bgC = kmeans(bgSamples, 5);
    const auto fgC = kmeans(fgSamples, 4);
    for (int y = 0; y < h; ++y)
      for (int x = 0; x < w; ++x) {
        const size_t i = static_cast<size_t>(y) * w + x;
        const float dB = minDist2(feats[i], bgC), dF = minDist2(feats[i], fgC);
        const double p = dB / (dB + dF + 1e-6);
        const double dx = (x + 0.5) / w - cx, dy = (y + 0.5) / h - cy;
        const double prior = std::exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
        score[i] = static_cast<uint8_t>(std::clamp(std::lround(255 * p * (0.4 + 0.6 * prior)), 0L, 255L));
      }
    const int t = std::clamp(otsu(score), 77, 179);  // 0.3 .. 0.7
    for (size_t i = 0; i < score.size(); ++i) bin.pixels[i] = score[i] >= t ? 255 : 0;
    if (round == 1) break;
    // EM step: re-learn both colour models from the first estimate.
    const Image8 core = erodeMask(bin, 2), halo = dilateMask(bin, 3);
    auto fg = collect(feats, w, h, [&](int x, int y) { return core.at(x, y)[0] != 0; });
    auto bg = collect(feats, w, h, [&](int x, int y) { return inBand(x, y) || halo.at(x, y)[0] == 0; });
    if (fg.size() < 50 || bg.size() < 50) break;
    fgSamples = std::move(fg);
    bgSamples = std::move(bg);
  }

  bin = dilateMask(erodeMask(bin, 1), 1);  // open: drop speckle
  bin = erodeMask(dilateMask(bin, 2), 2);  // close: bridge thin gaps
  const Box* hint = hasHint ? &o.hint : nullptr;
  mask = selectSubject(bin, hint);
  fillHoles(mask, 0.08);

  long area = 0;
  for (uint8_t v : mask.pixels) area += v ? 1 : 0;
  const double fraction = static_cast<double>(area) / (static_cast<double>(w) * h);
  if (fraction < 0.005 || fraction > 0.95) std::fill(mask.pixels.begin(), mask.pixels.end(), 0);
  return mask;
}

}  // namespace threed::math
