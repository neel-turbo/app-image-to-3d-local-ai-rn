// Tests for the "capture only the object" pipeline: image I/O, EXIF
// orientation, mask maths, fallback segmentation, cut-outs, end to end.
#include <chrono>
#include <cstdio>
#include <fstream>
#include <iostream>
#include <string>

#include "../core/ImageIO.hpp"
#include "../core/Mask.hpp"
#include "../core/PhotoAnalyzer.hpp"
#include "../core/Segmenter.hpp"
#include "../core/Subject.hpp"
#include "MiniTest.hpp"

using namespace threed::math;

#ifndef FIXTURES_DIR
#define FIXTURES_DIR "fixtures"
#endif
static std::string fx(const char* name) { return std::string(FIXTURES_DIR) + "/" + name; }
static std::string tmp(const std::string& name) { return "/tmp/threed_subject_" + name; }

namespace {

uint32_t lcg(uint32_t& s) { return s = s * 1664525u + 1013904223u; }

// Grey, slightly noisy tabletop with a red/orange textured ellipse.
Image8 scene(int w, int h, double cx, double cy, double rx, double ry, bool stripes = false, Image8* truth = nullptr) {
  Image8 img = Image8::make(w, h, 3);
  if (truth) *truth = Image8::make(w, h, 1);
  uint32_t seed = 7;
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) {
      const double nx = (x + 0.5) / w - cx, ny = (y + 0.5) / h - cy;
      const bool inside = (nx * nx) / (rx * rx) + (ny * ny) / (ry * ry) <= 1.0;
      const int noise = static_cast<int>(lcg(seed) >> 28) - 8;
      uint8_t* p = img.at(x, y);
      if (inside) {
        const int tex = ((x / 6 + y / 6) % 2) ? 25 : 0;  // object texture
        p[0] = static_cast<uint8_t>(std::clamp(210 + noise - tex, 0, 255));
        p[1] = static_cast<uint8_t>(std::clamp(80 + noise + tex, 0, 255));
        p[2] = static_cast<uint8_t>(std::clamp(40 + noise, 0, 255));
        if (truth) truth->at(x, y)[0] = 255;
      } else {
        const int base = stripes ? (((x / 10) % 2) ? 200 : 120) : 170;
        p[0] = p[1] = static_cast<uint8_t>(std::clamp(base + noise, 0, 255));
        p[2] = static_cast<uint8_t>(std::clamp(base + 8 + noise, 0, 255));
      }
    }
  return img;
}

double iou(const Image8& a, const Image8& b) {
  long inter = 0, uni = 0;
  for (size_t i = 0; i < a.pixels.size(); ++i) {
    const bool x = a.pixels[i] != 0, y = b.pixels[i] != 0;
    inter += x && y;
    uni += x || y;
  }
  return uni ? static_cast<double>(inter) / uni : 0.0;
}

Image8 rect(int w, int h, int x0, int y0, int x1, int y1) {
  Image8 m = Image8::make(w, h, 1);
  for (int y = y0; y < y1; ++y)
    for (int x = x0; x < x1; ++x) m.at(x, y)[0] = 255;
  return m;
}

}  // namespace

TEST("exif: little/big endian orientation, non-JPEG and missing tag") {
  // Minimal JPEG: SOI, APP1(Exif, TIFF, IFD0 with one Orientation entry), EOI.
  auto make = [](bool little, uint16_t value) {
    std::vector<uint8_t> t = little ? std::vector<uint8_t>{'I', 'I', 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01, 3, 0, 1, 0, 0, 0,
                                                           static_cast<uint8_t>(value), 0, 0, 0, 0, 0, 0, 0}
                                    : std::vector<uint8_t>{'M', 'M', 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1,
                                                           0, static_cast<uint8_t>(value), 0, 0, 0, 0, 0, 0};
    std::vector<uint8_t> seg = {'E', 'x', 'i', 'f', 0, 0};
    seg.insert(seg.end(), t.begin(), t.end());
    std::vector<uint8_t> jpg = {0xFF, 0xD8, 0xFF, 0xE1, static_cast<uint8_t>((seg.size() + 2) >> 8),
                                static_cast<uint8_t>((seg.size() + 2) & 0xFF)};
    jpg.insert(jpg.end(), seg.begin(), seg.end());
    jpg.push_back(0xFF);
    jpg.push_back(0xD9);
    return jpg;
  };
  auto le = make(true, 8), be = make(false, 6), bad = make(true, 42);
  EXPECT_EQ(parseExifOrientation(le.data(), le.size()), 8);
  EXPECT_EQ(parseExifOrientation(be.data(), be.size()), 6);
  EXPECT_EQ(parseExifOrientation(bad.data(), bad.size()), 1);
  const uint8_t png[] = {0x89, 'P', 'N', 'G'};
  EXPECT_EQ(parseExifOrientation(png, sizeof png), 1);
  EXPECT_EQ(readExifOrientation(fx("oriented6.jpg")), 6);  // written by Pillow (big endian)
  EXPECT_EQ(readExifOrientation(fx("no_exif.jpg")), 1);
  EXPECT_EQ(readExifOrientation(fx("does-not-exist.jpg")), 1);
}

TEST("exif: damaged offsets and random bytes never read outside the buffer") {
  // IFD offset 0xFFFFFFFF: adding 2 to it wraps to 1 where size_t is 32 bits.
  std::vector<uint8_t> far = {0xFF, 0xD8, 0xFF, 0xE1, 0, 24, 'E', 'x', 'i', 'f', 0, 0, 'I', 'I', 42, 0, 0xFF, 0xFF, 0xFF, 0xFF, 1, 0, 0x12, 0x01, 3, 0, 1, 0};
  EXPECT_EQ(parseExifOrientation(far.data(), far.size()), 1);
  uint32_t seed = 7;
  auto next = [&] { return seed = seed * 1664525u + 1013904223u; };
  for (int round = 0; round < 20000; ++round) {
    std::vector<uint8_t> d(far.begin(), far.end());
    d.resize(far.size() + next() % 40);
    for (size_t i = far.size(); i < d.size(); ++i) d[i] = static_cast<uint8_t>(next() >> 24);
    for (int k = 0; k < 4; ++k) d[2 + next() % (d.size() - 2)] = static_cast<uint8_t>(next() >> 24);
    const std::vector<uint8_t> exact(d.begin(), d.end());  // no spare capacity: AddressSanitizer sees any overrun
    const int o = parseExifOrientation(exact.data(), exact.size());
    EXPECT(o >= 1 && o <= 8);
  }
}

TEST("decode: a small file claiming a huge picture is refused before allocating") {
  EXPECT(isDecodableSize(12000, 9000));  // 108 MP phone photo
  EXPECT(!isDecodableSize(50000, 50000));
  EXPECT(!isDecodableSize(2147483647, 2147483647));
  EXPECT(!isDecodableSize(0, 100));
  // Valid PNG header for 60000 x 60000, then nothing.
  const uint8_t png[] = {0x89, 'P', 'N', 'G', 13, 10, 26, 10, 0, 0, 0, 13, 'I', 'H', 'D', 'R', 0, 0, 0xEA, 0x60, 0, 0, 0xEA, 0x60, 8, 2, 0, 0, 0, 0, 0, 0, 0};
  const std::string file = "threed-huge.png";
  FILE* f = std::fopen(file.c_str(), "wb");
  std::fwrite(png, 1, sizeof png, f);
  std::fclose(f);
  EXPECT(decodeImageFile(file, 3).empty());
  std::remove(file.c_str());
}

TEST("png: write + read round trip (gray and RGBA)") {
  Image8 g = Image8::make(5, 3, 1);
  for (size_t i = 0; i < g.pixels.size(); ++i) g.pixels[i] = static_cast<uint8_t>(i * 17);
  EXPECT(writePng(tmp("g.png"), g));
  const Image8 back = decodeImageFile(tmp("g.png"), 1);
  EXPECT_EQ(back.width, 5);
  EXPECT(back.pixels == g.pixels);
  Image8 rgba = Image8::make(2, 2, 4, 9);
  EXPECT(writePng("file://" + tmp("rgba.png"), rgba));
  EXPECT(decodeImageFile(tmp("rgba.png"), 4).pixels == rgba.pixels);
  EXPECT(!writePng("/nonexistent-dir/x.png", g));
}

TEST("decode cache: same file decodes once, changed file decodes again") {
  Image8 a = Image8::make(8, 6, 3, 50);
  EXPECT(writePng(tmp("cache.png"), a));
  const auto first = decodeRgbCached(tmp("cache.png"));
  const auto second = decodeRgbCached("file://" + tmp("cache.png"));
  EXPECT(first && first.get() == second.get());
  releaseDecodeCache();
  const auto third = decodeRgbCached(tmp("cache.png"));
  EXPECT(third && third.get() != first.get());
  EXPECT(decodeRgbCached(tmp("missing.png")) == nullptr);
}

TEST("resize: area average when shrinking, bilinear when enlarging") {
  Image8 src = Image8::make(4, 2, 1);
  src.pixels = {0, 100, 200, 40, 0, 100, 200, 40};
  const Image8 half = resizeImage(src, 2, 1);
  EXPECT_EQ(int(half.pixels[0]), 50);
  EXPECT_EQ(int(half.pixels[1]), 120);
  const Image8 third = resizeImage(Image8::make(3, 3, 1, 90), 2, 2);  // fractional coverage keeps flat value
  for (uint8_t v : third.pixels) EXPECT_EQ(int(v), 90);
  const Image8 big = resizeImage(src, 8, 4);
  EXPECT_EQ(big.width, 8);
  EXPECT(big.at(0, 0)[0] <= big.at(2, 0)[0]);
}

TEST("components: labelling, subject selection drops specks and keeps a split-off handle") {
  Image8 m = rect(100, 80, 30, 20, 70, 60);                                   // main object
  for (int y = 30; y < 50; ++y) for (int x = 72; x < 80; ++x) m.at(x, y)[0] = 255;  // handle, 2px gap
  for (int y = 2; y < 5; ++y) for (int x = 2; x < 5; ++x) m.at(x, y)[0] = 255;     // speck in a corner
  for (int y = 70; y < 78; ++y) for (int x = 88; x < 98; ++x) m.at(x, y)[0] = 255;  // unrelated thing
  std::vector<int> labels;
  EXPECT_EQ(labelComponents(m, labels).size(), size_t{4});
  int significant = 0;
  const Image8 s = selectSubject(m, nullptr, &significant);
  EXPECT_EQ(significant, 3);               // speck is below 0.5% of the image
  EXPECT(s.at(50, 40)[0] && s.at(75, 40)[0]);  // object + handle kept
  EXPECT(!s.at(3, 3)[0] && !s.at(90, 72)[0]);  // speck + unrelated removed
}

TEST("components: hint box picks the object the camera was aiming at") {
  Image8 m = rect(100, 100, 5, 5, 45, 45);  // bigger, top-left
  for (int y = 60; y < 90; ++y) for (int x = 60; x < 90; ++x) m.at(x, y)[0] = 255;
  Box hint{0.55, 0.55, 0.4, 0.4};
  const Image8 s = selectSubject(m, &hint);
  EXPECT(s.at(75, 75)[0]);
  EXPECT(!s.at(20, 20)[0]);
}

TEST("fillHoles: closes small holes, keeps a real opening") {
  Image8 m = rect(100, 100, 10, 10, 90, 90);
  for (int y = 40; y < 43; ++y) for (int x = 40; x < 43; ++x) m.at(x, y)[0] = 0;  // 9 px hole
  for (int y = 20; y < 80; ++y) for (int x = 20; x < 80; ++x)
    if (x >= 55 && y >= 55) m.at(x, y)[0] = 0;                                   // 625 px opening
  fillHoles(m, 0.05);
  EXPECT(m.at(41, 41)[0]);
  EXPECT(!m.at(60, 60)[0]);
}

TEST("measureMask: box, area, centroid and cut-off edges") {
  const Image8 m = rect(200, 100, 0, 20, 100, 80);
  const MaskStats s = measureMask(m);
  EXPECT(s.found);
  EXPECT_NEAR(s.areaFraction, 0.3, 1e-9);
  EXPECT_NEAR(s.box.x, 0.0, 1e-9);
  EXPECT_NEAR(s.box.width, 0.5, 1e-9);
  EXPECT_NEAR(s.centerX, 0.25, 1e-9);
  EXPECT(s.touchesLeft && !s.touchesRight && !s.touchesTop && !s.touchesBottom);
  EXPECT(!measureMask(Image8::make(10, 10, 1)).found);
}

TEST("orientation: points, boxes, edges and pixels follow EXIF 3/6/8") {
  double u, v;
  orientPoint(0, 0, 6, u, v);  // stored top-left → upright top-right
  EXPECT_NEAR(u, 1, 1e-12);
  EXPECT_NEAR(v, 0, 1e-12);
  const Box b = orientBox(Box{0.1, 0.2, 0.3, 0.4}, 6);
  EXPECT_NEAR(b.x, 0.4, 1e-12);
  EXPECT_NEAR(b.y, 0.1, 1e-12);
  EXPECT_NEAR(b.width, 0.4, 1e-12);
  EXPECT_NEAR(b.height, 0.3, 1e-12);
  MaskStats s;
  s.touchesLeft = true;
  EXPECT(orientStats(s, 6).touchesTop);
  EXPECT(orientStats(s, 8).touchesBottom);
  EXPECT(orientStats(s, 3).touchesRight);
  // 3x2 image with distinct pixels; EXIF 6 rotates it to 2x3.
  Image8 img = Image8::make(3, 2, 1);
  img.pixels = {1, 2, 3, 4, 5, 6};
  const Image8 r6 = applyOrientation(img, 6);
  EXPECT_EQ(r6.width, 2);
  EXPECT_EQ(r6.height, 3);
  EXPECT((r6.pixels == std::vector<uint8_t>{4, 1, 5, 2, 6, 3}));
  EXPECT((applyOrientation(img, 8).pixels == std::vector<uint8_t>{3, 6, 2, 5, 1, 4}));
  EXPECT((applyOrientation(img, 3).pixels == std::vector<uint8_t>{6, 5, 4, 3, 2, 1}));
  // Pixel mapping agrees with point mapping for every orientation.
  for (int o = 1; o <= 8; ++o) {
    Image8 marker = Image8::make(5, 3, 1);
    marker.at(1, 0)[0] = 255;  // centre of pixel (1,0) = (0.3, 1/6)
    const Image8 out = applyOrientation(marker, o);
    orientPoint(1.5 / 5, 0.5 / 3, o, u, v);
    EXPECT_EQ(int(out.at(static_cast<int>(u * out.width), static_cast<int>(v * out.height))[0]), 255);
  }
}

TEST("segmentClassic: finds the object on a plain surface (IoU > 0.9)") {
  Image8 truth;
  const Image8 img = scene(320, 240, 0.5, 0.52, 0.22, 0.28, false, &truth);
  const Image8 mask = segmentClassic(img);
  EXPECT(iou(mask, truth) > 0.9);
}

TEST("segmentClassic: striped background + off-centre object with a hint box") {
  Image8 truth;
  const Image8 img = scene(320, 240, 0.68, 0.45, 0.14, 0.2, true, &truth);
  ClassicSegmentOptions o;
  o.hint = Box{0.52, 0.22, 0.32, 0.46};
  const Image8 mask = segmentClassic(img, o);
  EXPECT(iou(mask, truth) > 0.8);
}

TEST("segmentClassic: an empty table gives no object") {
  const Image8 img = scene(200, 150, 0.5, 0.5, 0.0001, 0.0001);
  const Image8 mask = segmentClassic(img);
  EXPECT(!measureMask(mask).found);
}

TEST("renderCutout: transparent crop, white square, orientation swaps size") {
  const Image8 img = scene(400, 300, 0.5, 0.5, 0.2, 0.25);
  Image8 alpha;
  scene(400, 300, 0.5, 0.5, 0.2, 0.25, false, &alpha);
  const Box box = measureMask(alpha).box;
  CutoutOptions o;
  o.maxSide = 128;
  const Image8 rgba = renderCutout(img, alpha, box, o);
  EXPECT_EQ(rgba.channels, 4);
  EXPECT_EQ(std::max(rgba.width, rgba.height), 128);
  EXPECT_EQ(int(rgba.at(0, 0)[3]), 0);                                        // corner: background removed
  EXPECT_EQ(int(rgba.at(rgba.width / 2, rgba.height / 2)[3]), 255);           // centre: object
  EXPECT(rgba.at(rgba.width / 2, rgba.height / 2)[0] > 150);                  // and it is the red object
  o.square = true;
  o.whiteBackground = true;
  o.allowUpscale = true;
  o.maxSide = 1024;
  const Image8 white = renderCutout(img, alpha, box, o);
  EXPECT_EQ(white.channels, 3);
  EXPECT_EQ(white.width, 1024);
  EXPECT_EQ(white.height, 1024);
  EXPECT_EQ(int(white.at(2, 2)[0]), 255);
  EXPECT_EQ(int(white.at(2, 2)[2]), 255);
  CutoutOptions rotated;
  rotated.orientation = 6;
  const Image8 wide = renderCutout(img, alpha, Box{0.1, 0.4, 0.8, 0.2}, rotated);
  EXPECT(wide.height > wide.width);  // stored landscape crop shown upright as portrait
}

TEST("processSubjectFile: platform mask path (refines specks, writes cut-outs)") {
  Image8 truth;
  const Image8 img = scene(800, 600, 0.5, 0.5, 0.2, 0.25, false, &truth);
  EXPECT(writePng(tmp("photo.png"), img));
  Image8 mask = resizeImage(truth, 400, 300);                         // platform masks are usually smaller
  for (int y = 5; y < 9; ++y) for (int x = 5; x < 9; ++x) mask.at(x, y)[0] = 255;  // speck
  EXPECT(writePng(tmp("mask.png"), mask));
  std::remove(tmp("preview.png").c_str());
  SubjectOptions o;
  o.maskPath = tmp("mask.png");
  o.previewPath = tmp("preview.png");
  o.aiPath = tmp("ai.png");
  o.aiSize = 256;
  const SubjectResult r = processSubjectFile(tmp("photo.png"), o);
  EXPECT(r.found);
  EXPECT_EQ(r.source, std::string("mask"));
  EXPECT_EQ(r.error, std::string(""));
  EXPECT_NEAR(r.stats.areaFraction, 3.14159 * 0.2 * 0.25, 0.01);
  EXPECT_NEAR(r.stats.centerX, 0.5, 0.01);
  EXPECT(!r.stats.touchesLeft && !r.stats.touchesTop);
  const Image8 preview = decodeImageFile(r.previewPath, 4);
  EXPECT(!preview.empty() && std::max(preview.width, preview.height) <= 512);
  EXPECT_EQ(int(preview.at(0, 0)[3]), 0);
  const Image8 ai = decodeImageFile(r.aiPath, 3);
  EXPECT_EQ(ai.width, 256);
  EXPECT_EQ(ai.height, 256);
}

TEST("processSubjectFile: falls back to C++ when the mask is missing or rotated") {
  const Image8 img = scene(600, 400, 0.5, 0.5, 0.2, 0.25);
  EXPECT(writePng(tmp("photo2.png"), img));
  SubjectOptions o;
  const SubjectResult classic = processSubjectFile(tmp("photo2.png"), o);
  EXPECT(classic.found);
  EXPECT_EQ(classic.source, std::string("classic"));
  EXPECT(writePng(tmp("rotated-mask.png"), Image8::make(400, 600, 1, 255)));  // portrait mask, landscape photo
  o.maskPath = tmp("rotated-mask.png");
  EXPECT_EQ(processSubjectFile(tmp("photo2.png"), o).source, std::string("classic"));
}

TEST("processSubjectFile: empty platform mask means no object; unreadable photo") {
  EXPECT(writePng(tmp("empty-mask.png"), Image8::make(300, 200, 1, 0)));
  SubjectOptions o;
  o.maskPath = tmp("empty-mask.png");
  o.previewPath = tmp("never.png");
  const SubjectResult r = processSubjectFile(tmp("photo2.png"), o);
  EXPECT(!r.found);
  EXPECT_EQ(r.source, std::string("mask"));
  EXPECT_EQ(r.previewPath, std::string(""));
  EXPECT_EQ(processSubjectFile(fx("not_an_image.jpg"), o).error, std::string("unreadable"));
}

TEST("processSubjectFile: EXIF-rotated JPEG reports upright stats") {
  // oriented6.jpg: stored 64x48, left half red; mask = left half → upright top half.
  Image8 mask = rect(64, 48, 0, 0, 32, 48);
  EXPECT(writePng(tmp("half-mask.png"), mask));
  SubjectOptions o;
  o.maskPath = tmp("half-mask.png");
  o.previewPath = tmp("half-preview.png");
  o.padding = 0;
  const SubjectResult r = processSubjectFile(fx("oriented6.jpg"), o);
  EXPECT(r.found);
  EXPECT_EQ(r.orientation, 6);
  EXPECT(r.stats.touchesTop && r.stats.touchesLeft && r.stats.touchesRight && !r.stats.touchesBottom);
  EXPECT_NEAR(r.stats.box.height, 0.5, 0.05);
  const Image8 preview = decodeImageFile(r.previewPath, 4);
  EXPECT(preview.width > preview.height);  // upright: the top half of a portrait photo is wide
}

TEST("processSubjectFile: an upright hint is mapped onto the stored grid (EXIF 6)") {
  // Stored 96x64: red square on the left, green on the right. Displayed upright
  // (rotated 90° clockwise) red is at the TOP and green at the BOTTOM.
  SubjectOptions o;
  o.hint = Box{0.25, 0.1, 0.5, 0.35};  // upright: the top object
  const SubjectResult top = processSubjectFile(fx("two_objects_o6.jpg"), o);
  EXPECT(top.found);
  EXPECT_EQ(top.orientation, 6);
  EXPECT(top.stats.centerY < 0.45);
  o.hint = Box{0.25, 0.55, 0.5, 0.35};  // upright: the bottom object
  const SubjectResult bottom = processSubjectFile(fx("two_objects_o6.jpg"), o);
  EXPECT(bottom.found);
  EXPECT(bottom.stats.centerY > 0.55);
}

TEST("analyze + subject on a 12 MP photo share one decode (timing printed)") {
  const Image8 big = scene(4000, 3000, 0.5, 0.5, 0.2, 0.25);
  EXPECT(writePng(tmp("big.png"), big));
  releaseDecodeCache();
  const auto t0 = std::chrono::steady_clock::now();
  const PhotoMetrics m = analyzePhotoFile(tmp("big.png"), 640);
  const auto t1 = std::chrono::steady_clock::now();
  SubjectOptions o;
  o.previewPath = tmp("big-preview.png");
  o.aiPath = tmp("big-ai.png");
  const SubjectResult r = processSubjectFile(tmp("big.png"), o);
  const auto t2 = std::chrono::steady_clock::now();
  EXPECT(m.width == 4000 && r.found);
  const auto ms = [](auto a, auto b) { return std::chrono::duration<double, std::milli>(b - a).count(); };
  std::cout << "      12 MP: decode+analyze " << static_cast<int>(ms(t0, t1)) << " ms, subject (cached decode, C++ fallback, 2 PNGs) "
            << static_cast<int>(ms(t1, t2)) << " ms\n";
}
