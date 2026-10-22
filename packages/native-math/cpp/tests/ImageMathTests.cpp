#include <atomic>
#include <cstdio>
#include <fstream>
#include <string>
#include <vector>

#include "../core/ImageMath.hpp"
#include "../core/PhotoAnalyzer.hpp"
#include "../core/Sha256.hpp"
#include "MiniTest.hpp"

using namespace threed::math;

#ifndef FIXTURES_DIR
#define FIXTURES_DIR "fixtures"
#endif
static std::string fixture(const char* name) { return std::string(FIXTURES_DIR) + "/" + name; }

static LumaImage makeImage(int w, int h, const std::function<uint8_t(int, int)>& f) {
  LumaImage img;
  img.width = w;
  img.height = h;
  img.pixels.resize(static_cast<size_t>(w) * h);
  for (int y = 0; y < h; ++y)
    for (int x = 0; x < w; ++x) img.pixels[static_cast<size_t>(y) * w + x] = f(x, y);
  return img;
}

static LumaImage boxBlur(const LumaImage& in, int r) {
  return makeImage(in.width, in.height, [&](int x, int y) {
    int sum = 0, n = 0;
    for (int dy = -r; dy <= r; ++dy)
      for (int dx = -r; dx <= r; ++dx) {
        const int xx = std::clamp(x + dx, 0, in.width - 1), yy = std::clamp(y + dy, 0, in.height - 1);
        sum += in.at(xx, yy);
        ++n;
      }
    return static_cast<uint8_t>(sum / n);
  });
}

// ---------------------------------------------------------------- SHA-256 ---
TEST("sha256: FIPS 180-4 test vectors") {
  EXPECT_EQ(Sha256::hash(""), std::string("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"));
  EXPECT_EQ(Sha256::hash("abc"), std::string("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
  EXPECT_EQ(Sha256::hash("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            std::string("248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"));
}

TEST("sha256: one million 'a' (multi-block)") {
  Sha256 h;
  const std::string chunk(1000, 'a');
  for (int i = 0; i < 1000; ++i) h.update(chunk);
  EXPECT_EQ(h.hexDigest(), std::string("cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0"));
}

TEST("sha256: streaming in odd chunk sizes equals one-shot") {
  std::string data;
  for (int i = 0; i < 5000; ++i) data.push_back(static_cast<char>(i * 31 % 251));
  Sha256 h;
  size_t pos = 0, step = 1;
  while (pos < data.size()) {
    const size_t n = std::min(step, data.size() - pos);
    h.update(reinterpret_cast<const uint8_t*>(data.data() + pos), n);
    pos += n;
    step = step * 3 % 97 + 1;
  }
  EXPECT_EQ(h.hexDigest(), Sha256::hash(data));
}

TEST("sha256File: hashes a file and returns nullopt for missing files") {
  const std::string path = "sha_test_tmp.bin";
  { std::ofstream(path, std::ios::binary) << "abc"; }
  const auto digest = sha256File(path);
  std::remove(path.c_str());
  EXPECT(digest.has_value());
  EXPECT_EQ(*digest, std::string("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"));
  EXPECT(!sha256File("/definitely/not/here.bin").has_value());
}

// -------------------------------------------------------------- hex & hash ---
TEST("hex: round trip and rejection of bad input") {
  uint64_t v = 0;
  EXPECT_EQ(toHex(0xdeadbeef01234567ULL), std::string("deadbeef01234567"));
  EXPECT(fromHex("DEADBEEF01234567", v));
  EXPECT_EQ(v, 0xdeadbeef01234567ULL);
  EXPECT(!fromHex("xyz", v));
  EXPECT(!fromHex("deadbeef0123456g", v));
}

TEST("hamming: identical, opposite, single bit") {
  EXPECT_EQ(hammingDistance(0, 0), 0);
  EXPECT_EQ(hammingDistance(0, ~uint64_t{0}), 64);
  EXPECT_EQ(hammingDistance(0b1000, 0), 1);
}

// --------------------------------------------------------------- downsample ---
TEST("downsample: area-average 4x4 -> 2x2") {
  const uint8_t src[16] = {0, 0, 100, 100, 0, 0, 100, 100, 200, 200, 50, 50, 200, 200, 50, 50};
  const LumaImage out = downsampleToLuma(src, 4, 4, 4, 1, 2);
  EXPECT_EQ(out.width, 2);
  EXPECT_EQ(out.height, 2);
  EXPECT_EQ(static_cast<int>(out.at(0, 0)), 0);
  EXPECT_EQ(static_cast<int>(out.at(1, 0)), 100);
  EXPECT_EQ(static_cast<int>(out.at(0, 1)), 200);
  EXPECT_EQ(static_cast<int>(out.at(1, 1)), 50);
}

TEST("downsample: RGB uses Rec.601 luma weights and never upsamples") {
  const uint8_t red[3] = {255, 0, 0}, green[3] = {0, 255, 0}, white[3] = {255, 255, 255};
  EXPECT_EQ(static_cast<int>(downsampleToLuma(red, 1, 1, 3, 3, 640).at(0, 0)), 76);
  EXPECT_EQ(static_cast<int>(downsampleToLuma(green, 1, 1, 3, 3, 640).at(0, 0)), 149);
  EXPECT_EQ(static_cast<int>(downsampleToLuma(white, 1, 1, 3, 3, 640).at(0, 0)), 255);
  EXPECT_EQ(downsampleToLuma(white, 1, 1, 3, 3, 640).width, 1);
}

TEST("downsample: rejects invalid input") {
  const uint8_t px[4] = {1, 2, 3, 4};
  EXPECT(downsampleToLuma(nullptr, 2, 2, 2, 1, 2).empty());
  EXPECT(downsampleToLuma(px, 2, 2, 2, 2, 2).empty());  // 2 channels unsupported
  EXPECT(downsampleToLuma(px, 2, 2, 1, 1, 2).empty());  // stride too small
  EXPECT(downsampleToLuma(px, 0, 2, 2, 1, 2).empty());
}

// ------------------------------------------------------------- focus/expo ---
TEST("laplacian variance: flat = 0, sharp edges >> blurred edges") {
  const auto flat = makeImage(64, 64, [](int, int) { return uint8_t{128}; });
  const auto checker = makeImage(64, 64, [](int x, int y) { return ((x / 4 + y / 4) % 2) ? uint8_t{230} : uint8_t{20}; });
  EXPECT_NEAR(laplacianVariance(flat), 0.0, 1e-9);
  const double sharp = laplacianVariance(checker);
  const double blurred = laplacianVariance(boxBlur(checker, 3));
  EXPECT(sharp > 1000.0);
  EXPECT(blurred < sharp / 5.0);
}

TEST("exposure stats: clipping fractions and mean") {
  const auto white = makeImage(10, 10, [](int, int) { return uint8_t{255}; });
  const auto black = makeImage(10, 10, [](int, int) { return uint8_t{0}; });
  const auto half = makeImage(10, 10, [](int x, int) { return x < 5 ? uint8_t{0} : uint8_t{255}; });
  EXPECT_NEAR(exposureStats(white).clippedHighlights, 1.0, 1e-9);
  EXPECT_NEAR(exposureStats(black).clippedShadows, 1.0, 1e-9);
  EXPECT_NEAR(exposureStats(half).meanLuma, 127.5, 1e-9);
  EXPECT_NEAR(contrastStdDev(half), 127.5, 1e-9);
}

TEST("dHash: gradients produce all-zero / all-one hashes") {
  const auto rising = makeImage(90, 80, [](int x, int) { return static_cast<uint8_t>(x * 2); });
  const auto falling = makeImage(90, 80, [](int x, int) { return static_cast<uint8_t>(255 - x * 2); });
  EXPECT_EQ(differenceHash(rising), uint64_t{0});
  EXPECT_EQ(differenceHash(falling), ~uint64_t{0});
}

// ----------------------------------------------------------------- assess ---
TEST("assess: issues are reported in fix-first order") {
  PhotoMetrics m;
  m.width = m.height = 100;
  m.sharpness = 500; m.contrast = 50; m.exposure.meanLuma = 128;
  assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("ok"));
  EXPECT(m.quality > 0.9);

  m.exposure.meanLuma = 20; assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("too-dark"));
  m.exposure.meanLuma = 240; assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("overexposed"));
  m.exposure.meanLuma = 128; m.sharpness = 10; assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("blurry"));
  EXPECT(m.quality < 0.5);
  m.sharpness = 500; m.contrast = 3; assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("low-contrast"));
  m.width = 0; assess(m);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("unreadable"));
  EXPECT_NEAR(m.quality, 0.0, 1e-12);
}

// -------------------------------------------------------- overlap advice ---
TEST("compareShots: too-similar / good / too-far / invalid") {
  EXPECT_EQ(std::string(adviceName(compareShots(0x0ULL, 0x1ULL).advice)), std::string("too-similar"));
  EXPECT_EQ(std::string(adviceName(compareShots(0x0ULL, 0x3FFULL).advice)), std::string("good"));  // 10 bits
  EXPECT_EQ(std::string(adviceName(compareShots(0x0ULL, 0xFFFFFFFFFFULL).advice)), std::string("too-far"));  // 40 bits
  EXPECT_EQ(compareShots(std::string("nope"), std::string("0000000000000000")).distance, -1);
  EXPECT_EQ(std::string(adviceName(compareShots(std::string("0000000000000000"), std::string("00000000000003ff")).advice)), std::string("good"));
}

// ---------------------------------------------------- real files (stb) ---
TEST("analyzePhotoFile: sharp textured JPEG is ok") {
  const auto m = analyzePhotoFile(fixture("sharp.jpg"), 640);
  EXPECT_EQ(m.width, 800);
  EXPECT_EQ(m.height, 600);
  EXPECT_EQ(std::string(issueName(m.issue)), std::string("ok"));
  EXPECT(m.quality > 0.7);
}

TEST("analyzePhotoFile: blurred JPEG is flagged blurry") {
  const auto sharp = analyzePhotoFile(fixture("sharp.jpg"), 640);
  const auto blurry = analyzePhotoFile(fixture("blurry.jpg"), 640);
  EXPECT_EQ(std::string(issueName(blurry.issue)), std::string("blurry"));
  EXPECT(blurry.sharpness < sharp.sharpness / 10.0);
}

TEST("analyzePhotoFile: dark and overexposed PNGs") {
  EXPECT_EQ(std::string(issueName(analyzePhotoFile(fixture("dark.png"), 640).issue)), std::string("too-dark"));
  EXPECT_EQ(std::string(issueName(analyzePhotoFile(fixture("overexposed.png"), 640).issue)), std::string("overexposed"));
}

TEST("analyzePhotoFile: file:// URLs and unreadable files") {
  const auto viaUrl = analyzePhotoFile("file://" + fixture("sharp.jpg"), 640);
  EXPECT_EQ(viaUrl.width, 800);
  EXPECT_EQ(std::string(issueName(analyzePhotoFile(fixture("not_an_image.jpg"), 640).issue)), std::string("unreadable"));
  EXPECT_EQ(std::string(issueName(analyzePhotoFile(fixture("missing.jpg"), 640).issue)), std::string("unreadable"));
  EXPECT_EQ(normalizeFilePath("file:///var/My%20Photos/a.jpg"), std::string("/var/My Photos/a.jpg"));
}

TEST("overlap: small move is good, identical is too-similar, big change is too-far") {
  const auto a = analyzePhotoFile(fixture("sharp.jpg"), 640);
  const auto shifted = analyzePhotoFile(fixture("sharp_shifted.jpg"), 640);
  const auto rotated = analyzePhotoFile(fixture("sharp_rotated.jpg"), 640);
  EXPECT_EQ(std::string(adviceName(compareShots(a.hash, a.hash).advice)), std::string("too-similar"));
  const auto small = compareShots(a.hash, shifted.hash);
  const auto big = compareShots(a.hash, rotated.hash);
  EXPECT(small.distance < big.distance);
  EXPECT_EQ(std::string(adviceName(small.advice)), std::string("good"));
  EXPECT_EQ(std::string(adviceName(big.advice)), std::string("too-far"));
}

// ----------------------------------------------------------- work queue ---
TEST("SerialWorkQueue: runs jobs in FIFO order off the calling thread") {
  SerialWorkQueue queue;
  std::vector<int> order;
  std::mutex m;
  const auto caller = std::this_thread::get_id();
  std::atomic<bool> offThread{true};
  for (int i = 0; i < 200; ++i) {
    queue.enqueue([&, i] {
      if (std::this_thread::get_id() == caller) offThread = false;
      std::lock_guard<std::mutex> lock(m);
      order.push_back(i);
    });
  }
  queue.enqueue([] { throw std::runtime_error("job failure must not kill the worker"); });
  queue.enqueue([&] { std::lock_guard<std::mutex> lock(m); order.push_back(999); });
  queue.drain();
  EXPECT_EQ(order.size(), size_t{201});
  for (int i = 0; i < 200; ++i) EXPECT_EQ(order[static_cast<size_t>(i)], i);
  EXPECT_EQ(order.back(), 999);
  EXPECT(offThread.load());
}

int main() {
  std::cout << "ThreeD native math tests\n";
  return minitest::runAll();
}
