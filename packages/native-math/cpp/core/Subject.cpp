#include "Subject.hpp"

#include <algorithm>
#include <chrono>
#include <cmath>

#include "Segmenter.hpp"

namespace threed::math {

namespace {
// One bilinear lookup for all three colour channels.
inline void sampleRgb(const Image8& img, double x, double y, double& r, double& g, double& b) {
  x = std::clamp(x, 0.0, img.width - 1.0);
  y = std::clamp(y, 0.0, img.height - 1.0);
  const int x0 = static_cast<int>(x), y0 = static_cast<int>(y);
  const int x1 = std::min(x0 + 1, img.width - 1), y1 = std::min(y0 + 1, img.height - 1);
  const double fx = x - x0, fy = y - y0;
  const double w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
  const uint8_t *a = img.at(x0, y0), *b2 = img.at(x1, y0), *c = img.at(x0, y1), *d = img.at(x1, y1);
  r = w00 * a[0] + w10 * b2[0] + w01 * c[0] + w11 * d[0];
  g = w00 * a[1] + w10 * b2[1] + w01 * c[1] + w11 * d[1];
  b = w00 * a[2] + w10 * b2[2] + w01 * c[2] + w11 * d[2];
}
}  // namespace

Image8 renderCutout(const Image8& rgb, const Image8& alpha, const Box& box, const CutoutOptions& o) {
  if (rgb.empty() || alpha.empty() || !box.valid()) return {};
  const double W = rgb.width, H = rgb.height;
  const double bw = box.width * W, bh = box.height * H;
  const double pad = o.padding * std::max(bw, bh);
  double x0 = box.x * W - pad, y0 = box.y * H - pad, cw = bw + 2 * pad, ch = bh + 2 * pad;
  if (o.square) {
    const double side = std::max(cw, ch);
    x0 -= (side - cw) / 2;
    y0 -= (side - ch) / 2;
    cw = ch = side;
  }
  double scale = o.maxSide / std::max(cw, ch);
  if (!o.allowUpscale) scale = std::min(scale, 1.0);
  const int ow = std::max(1, static_cast<int>(std::lround(cw * scale)));
  const int oh = std::max(1, static_cast<int>(std::lround(ch * scale)));
  // Supersample when shrinking so edges and texture stay clean (no aliasing).
  const int n = std::clamp(static_cast<int>(std::ceil(1.0 / scale)), 1, 3);
  const double ax = alpha.width / W, ay = alpha.height / H;
  const int channels = o.whiteBackground ? 3 : 4;
  Image8 out = Image8::make(ow, oh, channels);
  const double nn = static_cast<double>(n) * n;
  for (int oy = 0; oy < oh; ++oy)
    for (int ox = 0; ox < ow; ++ox) {
      double r = 0, g = 0, b = 0, a = 0;
      for (int sy = 0; sy < n; ++sy)
        for (int sx = 0; sx < n; ++sx) {
          const double px = x0 + (ox + (sx + 0.5) / n) / scale;
          const double py = y0 + (oy + (sy + 0.5) / n) / scale;
          if (px < 0 || py < 0 || px >= W || py >= H) continue;  // outside the photo = transparent
          const double al = sampleBilinear(alpha, px * ax - 0.5, py * ay - 0.5, 0) / 255.0;
          if (al <= 0) continue;
          double sr, sg, sb;
          sampleRgb(rgb, px - 0.5, py - 0.5, sr, sg, sb);
          r += al * sr;
          g += al * sg;
          b += al * sb;
          a += al;
        }
      uint8_t* p = out.at(ox, oy);
      if (o.whiteBackground) {
        const double white = (nn - a) * 255.0;
        p[0] = static_cast<uint8_t>(std::clamp(std::lround((r + white) / nn), 0L, 255L));
        p[1] = static_cast<uint8_t>(std::clamp(std::lround((g + white) / nn), 0L, 255L));
        p[2] = static_cast<uint8_t>(std::clamp(std::lround((b + white) / nn), 0L, 255L));
      } else if (a > 0) {
        p[0] = static_cast<uint8_t>(std::clamp(std::lround(r / a), 0L, 255L));
        p[1] = static_cast<uint8_t>(std::clamp(std::lround(g / a), 0L, 255L));
        p[2] = static_cast<uint8_t>(std::clamp(std::lround(b / a), 0L, 255L));
        p[3] = static_cast<uint8_t>(std::clamp(std::lround(255.0 * a / nn), 0L, 255L));
      }
    }
  return applyOrientation(out, o.orientation);
}

SubjectResult processSubjectFile(const std::string& photoPath, const SubjectOptions& o) {
  const auto started = std::chrono::steady_clock::now();
  SubjectResult r;
  auto finish = [&]() {
    releaseDecodeCache();  // the 36 MB RGB copy is no longer needed
    r.ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - started).count();
    return r;
  };

  auto rgb = decodeRgbCached(photoPath);
  if (!rgb || rgb->empty()) {
    r.error = "unreadable";
    return finish();
  }
  r.orientation = readExifOrientation(photoPath);
  // Everything below works on a <= 1600 px copy: plenty for a 512 px preview
  // and a 1024 px AI input (Hunyuan3D conditions on ~518 px), 5x fewer pixels.
  const double midScale = std::min(1.0, 1600.0 / std::max(rgb->width, rgb->height));
  const Image8 mid = midScale < 1.0 ? resizeImage(*rgb, std::max(1, static_cast<int>(std::lround(rgb->width * midScale))),
                                                  std::max(1, static_cast<int>(std::lround(rgb->height * midScale))))
                                    : *rgb;
  rgb.reset();
  releaseDecodeCache();  // the full-resolution copy (~36 MB for 12 MP) is no longer needed
  const int W = mid.width, H = mid.height;
  const double s = std::min(1.0, static_cast<double>(o.workingSize) / std::max(W, H));
  const int ww = std::max(16, static_cast<int>(std::lround(W * s)));
  const int wh = std::max(16, static_cast<int>(std::lround(H * s)));
  // Live-preview hints are upright; masks and pixels use the stored grid.
  Box storedHint = o.hint;
  if (storedHint.valid() && o.hintUpright) {
    const int inverse = r.orientation == 6 ? 8 : r.orientation == 8 ? 6 : r.orientation;
    storedHint = orientBox(o.hint, inverse);
  }
  const Box* hint = storedHint.valid() ? &storedHint : nullptr;

  Image8 keep;   // binary subject mask at working resolution
  Image8 alpha;  // soft matte used for the cut-outs (any resolution)
  bool maskUsable = false;
  if (!o.maskPath.empty()) {
    const Image8 m = decodeImageFile(o.maskPath, 1);
    // The platform mask must be in the photo's stored orientation.
    const bool sameAspect =
        !m.empty() && std::fabs((static_cast<double>(m.width) / m.height) / (static_cast<double>(W) / H) - 1.0) < 0.03;
    if (sameAspect) {
      maskUsable = true;
      r.source = "mask";
      const Image8 bin = thresholdMask(resizeImage(m, ww, wh), 128);
      keep = selectSubject(bin, hint);
      fillHoles(keep, 0.05);
      // Keep the model's soft edges, but only around the selected subject;
      // filled holes become fully opaque.
      const Image8 gate = dilateMask(keep, 1);
      alpha = Image8::make(m.width, m.height, 1);
      for (int y = 0; y < m.height; ++y)
        for (int x = 0; x < m.width; ++x) {
          const int kx = std::min(ww - 1, x * ww / m.width), ky = std::min(wh - 1, y * wh / m.height);
          if (!gate.at(kx, ky)[0]) continue;
          const bool filledHole = keep.at(kx, ky)[0] && !bin.at(kx, ky)[0];
          alpha.at(x, y)[0] = filledHole ? 255 : m.at(x, y)[0];
        }
    }
  }
  if (!maskUsable) {
    ClassicSegmentOptions co;
    if (hint) co.hint = *hint;
    keep = segmentClassic(resizeImage(mid, ww, wh), co);
    alpha = blurMask(keep, 1);
    r.source = "classic";
  }

  const MaskStats stored = measureMask(keep);
  if (!stored.found) return finish();  // no object: found = false, no cut-outs
  r.found = true;
  r.stats = orientStats(stored, r.orientation);

  if (!o.previewPath.empty()) {
    CutoutOptions co;
    co.maxSide = o.previewMaxSide;
    co.padding = o.padding;
    co.orientation = r.orientation;
    if (writePng(o.previewPath, renderCutout(mid, alpha, stored.box, co))) r.previewPath = o.previewPath;
    else r.error = "preview-write-failed";
  }
  if (!o.aiPath.empty()) {
    // Image-to-3D models expect the object centred on a clean background.
    CutoutOptions co;
    co.maxSide = o.aiSize;
    co.square = true;
    co.whiteBackground = true;
    co.padding = 0.15;
    co.allowUpscale = true;
    co.orientation = r.orientation;
    if (writeImage(o.aiPath, renderCutout(mid, alpha, stored.box, co))) r.aiPath = o.aiPath;
    else r.error = "ai-write-failed";
  }
  return finish();
}

}  // namespace threed::math
