#include "Mask.hpp"

#include <algorithm>
#include <cmath>
#include <deque>

namespace threed::math {

namespace {

// Separable exact area-average weights for one axis, flattened for speed:
// output d uses taps[offset[d] .. offset[d + 1]).
struct Taps {
  std::vector<int> offset;
  std::vector<int> src;
  std::vector<float> weight;
};

Taps areaTaps(int srcSize, int dstSize) {
  Taps t;
  t.offset.reserve(static_cast<size_t>(dstSize) + 1);
  const double scale = static_cast<double>(srcSize) / dstSize;
  for (int d = 0; d < dstSize; ++d) {
    t.offset.push_back(static_cast<int>(t.src.size()));
    const double start = d * scale, end = (d + 1) * scale;
    const int s0 = static_cast<int>(std::floor(start));
    const int s1 = std::min(srcSize - 1, static_cast<int>(std::ceil(end)) - 1);
    for (int s = s0; s <= s1; ++s) {
      const double cover = std::min(end, s + 1.0) - std::max(start, static_cast<double>(s));
      if (cover > 1e-9) {
        t.src.push_back(s);
        t.weight.push_back(static_cast<float>(cover / scale));
      }
    }
  }
  t.offset.push_back(static_cast<int>(t.src.size()));
  return t;
}

Image8 resizeArea(const Image8& src, int w, int h) {
  const int c = src.channels;
  const Taps tx = areaTaps(src.width, w);
  const Taps ty = areaTaps(src.height, h);
  Image8 dst = Image8::make(w, h, c);
  std::vector<float> row(static_cast<size_t>(w) * c), acc(static_cast<size_t>(w) * c);
  int cachedY = -1;  // consecutive output rows share at most one source row
  auto horizontal = [&](int sy) {
    if (sy == cachedY) return;
    cachedY = sy;
    const uint8_t* in = src.at(0, sy);
    std::fill(row.begin(), row.end(), 0.f);
    for (int x = 0; x < w; ++x) {
      float* o = row.data() + static_cast<size_t>(x) * c;
      for (int i = tx.offset[static_cast<size_t>(x)]; i < tx.offset[static_cast<size_t>(x) + 1]; ++i) {
        const float wt = tx.weight[static_cast<size_t>(i)];
        const uint8_t* p = in + static_cast<size_t>(tx.src[static_cast<size_t>(i)]) * c;
        for (int ch = 0; ch < c; ++ch) o[ch] += wt * p[ch];
      }
    }
  };
  for (int oy = 0; oy < h; ++oy) {
    std::fill(acc.begin(), acc.end(), 0.f);
    for (int i = ty.offset[static_cast<size_t>(oy)]; i < ty.offset[static_cast<size_t>(oy) + 1]; ++i) {
      horizontal(ty.src[static_cast<size_t>(i)]);
      const float wt = ty.weight[static_cast<size_t>(i)];
      for (size_t j = 0; j < acc.size(); ++j) acc[j] += wt * row[j];
    }
    uint8_t* out = dst.at(0, oy);
    for (size_t j = 0; j < acc.size(); ++j) out[j] = static_cast<uint8_t>(std::clamp(std::lround(acc[j]), 0L, 255L));
  }
  return dst;
}

Image8 resizeBilinear(const Image8& src, int w, int h) {
  Image8 dst = Image8::make(w, h, src.channels);
  const double sx = static_cast<double>(src.width) / w, sy = static_cast<double>(src.height) / h;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x)
      for (int k = 0; k < src.channels; ++k)
        dst.at(x, y)[k] = static_cast<uint8_t>(
            std::clamp(std::lround(sampleBilinear(src, (x + 0.5) * sx - 0.5, (y + 0.5) * sy - 0.5, k)), 0L, 255L));
  return dst;
}

// Row-wise then column-wise running max (dilate) or min (erode).
Image8 morph(const Image8& bin, int r, bool dilate) {
  if (r <= 0 || bin.empty()) return bin;
  const int w = bin.width, h = bin.height;
  Image8 tmp = Image8::make(w, h, 1), out = Image8::make(w, h, 1);
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      uint8_t v = dilate ? 0 : 255;
      for (int dx = -r; dx <= r; ++dx) {
        const uint8_t s = bin.at(std::clamp(x + dx, 0, w - 1), y)[0];
        v = dilate ? std::max(v, s) : std::min(v, s);
      }
      tmp.at(x, y)[0] = v;
    }
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      uint8_t v = dilate ? 0 : 255;
      for (int dy = -r; dy <= r; ++dy) {
        const uint8_t s = tmp.at(x, std::clamp(y + dy, 0, h - 1))[0];
        v = dilate ? std::max(v, s) : std::min(v, s);
      }
      out.at(x, y)[0] = v;
    }
  return out;
}

bool boxesOverlap(const Component& a, const Component& b, int slackX, int slackY) {
  return a.minX - slackX <= b.maxX && b.minX <= a.maxX + slackX && a.minY - slackY <= b.maxY && b.minY <= a.maxY + slackY;
}

}  // namespace

double sampleBilinear(const Image8& img, double x, double y, int c) {
  x = std::clamp(x, 0.0, img.width - 1.0);
  y = std::clamp(y, 0.0, img.height - 1.0);
  const int x0 = static_cast<int>(x), y0 = static_cast<int>(y);
  const int x1 = std::min(x0 + 1, img.width - 1), y1 = std::min(y0 + 1, img.height - 1);
  const double fx = x - x0, fy = y - y0;
  const double a = img.at(x0, y0)[c], b = img.at(x1, y0)[c], d = img.at(x0, y1)[c], e = img.at(x1, y1)[c];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (d * (1 - fx) + e * fx) * fy;
}

Image8 resizeImage(const Image8& src, int width, int height) {
  if (src.empty() || width <= 0 || height <= 0) return {};
  if (width == src.width && height == src.height) return src;
  if (width <= src.width && height <= src.height) return resizeArea(src, width, height);
  return resizeBilinear(src, width, height);
}

Image8 thresholdMask(const Image8& gray, int t) {
  Image8 out = Image8::make(gray.width, gray.height, 1);
  for (int y = 0; y < gray.height; ++y)
    for (int x = 0; x < gray.width; ++x) out.at(x, y)[0] = gray.at(x, y)[0] >= t ? 255 : 0;
  return out;
}

Image8 dilateMask(const Image8& bin, int r) { return morph(bin, r, true); }
Image8 erodeMask(const Image8& bin, int r) { return morph(bin, r, false); }

Image8 blurMask(const Image8& gray, int r) {
  if (r <= 0 || gray.empty()) return gray;
  const int w = gray.width, h = gray.height;
  Image8 tmp = Image8::make(w, h, 1), out = Image8::make(w, h, 1);
  const int n = 2 * r + 1;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      int sum = 0;
      for (int dx = -r; dx <= r; ++dx) sum += gray.at(std::clamp(x + dx, 0, w - 1), y)[0];
      tmp.at(x, y)[0] = static_cast<uint8_t>(sum / n);
    }
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      int sum = 0;
      for (int dy = -r; dy <= r; ++dy) sum += tmp.at(x, std::clamp(y + dy, 0, h - 1))[0];
      out.at(x, y)[0] = static_cast<uint8_t>(sum / n);
    }
  return out;
}

std::vector<Component> labelComponents(const Image8& bin, std::vector<int>& labels) {
  const int w = bin.width, h = bin.height;
  labels.assign(static_cast<size_t>(w) * h, -1);
  std::vector<Component> comps;
  std::vector<int> queue;
  queue.reserve(static_cast<size_t>(w) * h / 4 + 16);
  for (int start = 0; start < w * h; ++start) {
    if (labels[static_cast<size_t>(start)] != -1 || bin.pixels[static_cast<size_t>(start)] == 0) continue;
    const int id = static_cast<int>(comps.size());
    Component c;
    c.minX = c.maxX = start % w;
    c.minY = c.maxY = start / w;
    queue.clear();
    queue.push_back(start);
    labels[static_cast<size_t>(start)] = id;
    for (size_t qi = 0; qi < queue.size(); ++qi) {
      const int p = queue[qi], x = p % w, y = p / w;
      ++c.area;
      c.sumX += x;
      c.sumY += y;
      c.minX = std::min(c.minX, x);
      c.maxX = std::max(c.maxX, x);
      c.minY = std::min(c.minY, y);
      c.maxY = std::max(c.maxY, y);
      const int nb[4] = {x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1};
      for (int q : nb) {
        if (q < 0 || labels[static_cast<size_t>(q)] != -1 || bin.pixels[static_cast<size_t>(q)] == 0) continue;
        labels[static_cast<size_t>(q)] = id;
        queue.push_back(q);
      }
    }
    comps.push_back(c);
  }
  return comps;
}

Image8 selectSubject(const Image8& bin, const Box* hint, int* significant) {
  Image8 out = Image8::make(bin.width, bin.height, 1);
  if (bin.empty()) return out;
  std::vector<int> labels;
  const auto comps = labelComponents(bin, labels);
  const double total = static_cast<double>(bin.width) * bin.height;
  int sig = 0;
  for (const auto& c : comps) sig += c.area >= 0.005 * total ? 1 : 0;
  if (significant) *significant = sig;
  if (comps.empty()) return out;

  // Score = area, discounted by distance from the centre (or the hint box).
  const double cx = hint && hint->valid() ? hint->cx() : 0.5, cy = hint && hint->valid() ? hint->cy() : 0.5;
  int best = -1;
  double bestScore = -1;
  for (size_t i = 0; i < comps.size(); ++i) {
    const auto& c = comps[i];
    const double mx = c.sumX / c.area / bin.width, my = c.sumY / c.area / bin.height;
    const double d = std::hypot(mx - cx, my - cy) / std::hypot(0.5, 0.5);  // 0..~1.4
    double score = c.area * std::max(0.05, 1.0 - 0.6 * d);
    if (hint && hint->valid() && mx >= hint->x && mx <= hint->x + hint->width && my >= hint->y &&
        my <= hint->y + hint->height)
      score *= 1.5;
    if (score > bestScore) {
      bestScore = score;
      best = static_cast<int>(i);
    }
  }
  const Component& main = comps[static_cast<size_t>(best)];
  std::vector<char> keep(comps.size(), 0);
  keep[static_cast<size_t>(best)] = 1;
  const int slackX = std::max(1, bin.width / 20), slackY = std::max(1, bin.height / 20);
  for (size_t i = 0; i < comps.size(); ++i)
    if (!keep[i] && comps[i].area >= 0.10 * main.area && boxesOverlap(main, comps[i], slackX, slackY)) keep[i] = 1;
  for (size_t p = 0; p < labels.size(); ++p)
    if (labels[p] >= 0 && keep[static_cast<size_t>(labels[p])]) out.pixels[p] = 255;
  return out;
}

void fillHoles(Image8& bin, double maxHoleFraction) {
  if (bin.empty()) return;
  const int w = bin.width, h = bin.height;
  // Background reachable from the border is "outside"; the rest are holes.
  std::vector<char> outside(static_cast<size_t>(w) * h, 0);
  std::deque<int> q;
  auto seed = [&](int x, int y) {
    const size_t p = static_cast<size_t>(y) * w + x;
    if (!outside[p] && bin.pixels[p] == 0) {
      outside[p] = 1;
      q.push_back(static_cast<int>(p));
    }
  };
  for (int x = 0; x < w; ++x) seed(x, 0), seed(x, h - 1);
  for (int y = 0; y < h; ++y) seed(0, y), seed(w - 1, y);
  while (!q.empty()) {
    const int p = q.front();
    q.pop_front();
    const int x = p % w, y = p / w;
    if (x > 0) seed(x - 1, y);
    if (x < w - 1) seed(x + 1, y);
    if (y > 0) seed(x, y - 1);
    if (y < h - 1) seed(x, y + 1);
  }
  long objectArea = 0;
  Image8 holes = Image8::make(w, h, 1);
  for (size_t p = 0; p < outside.size(); ++p) {
    if (bin.pixels[p]) ++objectArea;
    else if (!outside[p]) holes.pixels[p] = 255;
  }
  std::vector<int> labels;
  const auto comps = labelComponents(holes, labels);
  for (size_t p = 0; p < labels.size(); ++p)
    if (labels[p] >= 0 && comps[static_cast<size_t>(labels[p])].area <= maxHoleFraction * objectArea) bin.pixels[p] = 255;
}

MaskStats measureMask(const Image8& bin, double edgeMargin) {
  MaskStats s;
  if (bin.empty()) return s;
  const int w = bin.width, h = bin.height;
  const int mx = std::max(1, static_cast<int>(std::lround(edgeMargin * w)));
  const int my = std::max(1, static_cast<int>(std::lround(edgeMargin * h)));
  long area = 0;
  double sx = 0, sy = 0;
  int minX = w, minY = h, maxX = -1, maxY = -1;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      if (!bin.at(x, y)[0]) continue;
      ++area;
      sx += x;
      sy += y;
      minX = std::min(minX, x);
      maxX = std::max(maxX, x);
      minY = std::min(minY, y);
      maxY = std::max(maxY, y);
    }
  if (area == 0) return s;
  s.found = true;
  s.areaFraction = static_cast<double>(area) / (static_cast<double>(w) * h);
  s.box = Box{static_cast<double>(minX) / w, static_cast<double>(minY) / h, static_cast<double>(maxX - minX + 1) / w,
              static_cast<double>(maxY - minY + 1) / h};
  s.centerX = (sx / area + 0.5) / w;
  s.centerY = (sy / area + 0.5) / h;
  s.touchesLeft = minX < mx;
  s.touchesRight = maxX >= w - mx;
  s.touchesTop = minY < my;
  s.touchesBottom = maxY >= h - my;
  std::vector<int> labels;
  int sig = 0;
  for (const auto& c : labelComponents(bin, labels)) sig += c.area >= 0.005 * w * h ? 1 : 0;
  s.components = sig;
  return s;
}

void orientPoint(double x, double y, int o, double& u, double& v) {
  switch (o) {
    case 2: u = 1 - x, v = y; break;
    case 3: u = 1 - x, v = 1 - y; break;
    case 4: u = x, v = 1 - y; break;
    case 5: u = y, v = x; break;
    case 6: u = 1 - y, v = x; break;  // stored image must turn 90° clockwise
    case 7: u = 1 - y, v = 1 - x; break;
    case 8: u = y, v = 1 - x; break;  // 90° counter-clockwise
    default: u = x, v = y; break;
  }
}

Box orientBox(const Box& b, int o) {
  double u0, v0, u1, v1;
  orientPoint(b.x, b.y, o, u0, v0);
  orientPoint(b.x + b.width, b.y + b.height, o, u1, v1);
  return Box{std::min(u0, u1), std::min(v0, v1), std::fabs(u1 - u0), std::fabs(v1 - v0)};
}

MaskStats orientStats(const MaskStats& s, int o) {
  MaskStats r = s;
  r.box = orientBox(s.box, o);
  orientPoint(s.centerX, s.centerY, o, r.centerX, r.centerY);
  r.touchesLeft = r.touchesRight = r.touchesTop = r.touchesBottom = false;
  // Map each stored edge's midpoint to find which upright edge it became.
  auto mark = [&](bool touches, double x, double y) {
    if (!touches) return;
    double u, v;
    orientPoint(x, y, o, u, v);
    if (u < 0.25) r.touchesLeft = true;
    else if (u > 0.75) r.touchesRight = true;
    else if (v < 0.25) r.touchesTop = true;
    else r.touchesBottom = true;
  };
  mark(s.touchesLeft, 0.0, 0.5);
  mark(s.touchesRight, 1.0, 0.5);
  mark(s.touchesTop, 0.5, 0.0);
  mark(s.touchesBottom, 0.5, 1.0);
  return r;
}

Image8 applyOrientation(const Image8& img, int o) {
  if (img.empty() || o <= 1 || o > 8) return img;
  const bool swap = o >= 5;
  const int W = img.width, H = img.height;
  const int ow = swap ? H : W, oh = swap ? W : H;
  Image8 out = Image8::make(ow, oh, img.channels);
  for (int v = 0; v < oh; ++v)
    for (int u = 0; u < ow; ++u) {
      int x = u, y = v;  // inverse mapping, upright (u, v) -> stored (x, y)
      switch (o) {
        case 2: x = W - 1 - u, y = v; break;
        case 3: x = W - 1 - u, y = H - 1 - v; break;
        case 4: x = u, y = H - 1 - v; break;
        case 5: x = v, y = u; break;
        case 6: x = v, y = H - 1 - u; break;
        case 7: x = W - 1 - v, y = H - 1 - u; break;
        case 8: x = W - 1 - v, y = u; break;
        default: break;
      }
      std::copy_n(img.at(x, y), img.channels, out.at(u, v));
    }
  return out;
}

}  // namespace threed::math
