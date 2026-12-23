#include "ImageIO.hpp"

#include <sys/stat.h>

#include <algorithm>
#include <cctype>
#include <cstdio>
#include <mutex>

#define STBI_ONLY_JPEG
#define STBI_ONLY_PNG
#define STB_IMAGE_STATIC
#define STB_IMAGE_IMPLEMENTATION
#define STB_IMAGE_WRITE_STATIC
#define STB_IMAGE_WRITE_IMPLEMENTATION
// Third-party headers: silence their warnings without weakening ours.
#if defined(__clang__)
#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"
#pragma clang diagnostic ignored "-Wcomma"
#pragma clang diagnostic ignored "-Wshorten-64-to-32"
#pragma clang diagnostic ignored "-Wimplicit-fallthrough"
#pragma clang diagnostic ignored "-Wmissing-field-initializers"
#pragma clang diagnostic ignored "-Wsign-compare"
#elif defined(__GNUC__)
#pragma GCC diagnostic push
#pragma GCC diagnostic ignored "-Wunused-function"
#pragma GCC diagnostic ignored "-Wimplicit-fallthrough"
#pragma GCC diagnostic ignored "-Wmaybe-uninitialized"
#pragma GCC diagnostic ignored "-Wmissing-field-initializers"
#pragma GCC diagnostic ignored "-Wsign-compare"
#endif
#include "../third_party/stb_image.h"
#include "../third_party/stb_image_write.h"
#if defined(__clang__)
#pragma clang diagnostic pop
#elif defined(__GNUC__)
#pragma GCC diagnostic pop
#endif

namespace threed::math {

std::string normalizeFilePath(const std::string& pathOrUrl) {
  std::string path = pathOrUrl;
  const std::string scheme = "file://";
  if (path.rfind(scheme, 0) == 0) path = path.substr(scheme.size());
  std::string decoded;
  decoded.reserve(path.size());
  for (size_t i = 0; i < path.size(); ++i) {
    if (path[i] == '%' && i + 2 < path.size() && std::isxdigit(static_cast<unsigned char>(path[i + 1])) &&
        std::isxdigit(static_cast<unsigned char>(path[i + 2]))) {
      decoded.push_back(static_cast<char>(std::stoi(path.substr(i + 1, 2), nullptr, 16)));
      i += 2;
    } else {
      decoded.push_back(path[i]);
    }
  }
  return decoded;
}

Image8 decodeImageFile(const std::string& path, int channels) {
  Image8 out;
  if (channels < 1 || channels > 4) return out;
  const std::string file = normalizeFilePath(path);
  int w = 0, h = 0, inFile = 0;
  if (!stbi_info(file.c_str(), &w, &h, &inFile) || !isDecodableSize(w, h)) return out;
  stbi_uc* data = stbi_load(file.c_str(), &w, &h, &inFile, channels);
  if (!data) return out;
  out.width = w;
  out.height = h;
  out.channels = channels;
  out.pixels.assign(data, data + static_cast<size_t>(w) * h * channels);
  stbi_image_free(data);
  return out;
}

namespace {
struct CacheEntry {
  std::string path;
  long long size = -1;
  long long mtime = -1;
  std::shared_ptr<const Image8> image;
};
std::mutex& cacheMutex() {
  static std::mutex m;
  return m;
}
CacheEntry& cache() {
  static CacheEntry entry;
  return entry;
}
}  // namespace

std::shared_ptr<const Image8> decodeRgbCached(const std::string& pathOrUrl) {
  const std::string path = normalizeFilePath(pathOrUrl);
  struct stat st{};
  if (::stat(path.c_str(), &st) != 0) return nullptr;
  const long long size = static_cast<long long>(st.st_size);
  const long long mtime = static_cast<long long>(st.st_mtime);
  {
    std::lock_guard<std::mutex> lock(cacheMutex());
    const auto& c = cache();
    if (c.image && c.path == path && c.size == size && c.mtime == mtime) return c.image;
  }
  auto decoded = std::make_shared<Image8>(decodeImageFile(path, 3));
  if (decoded->empty()) return nullptr;
  std::lock_guard<std::mutex> lock(cacheMutex());
  cache() = CacheEntry{path, size, mtime, decoded};
  return decoded;
}

void releaseDecodeCache() {
  std::lock_guard<std::mutex> lock(cacheMutex());
  cache() = CacheEntry{};
}

bool writePng(const std::string& path, const Image8& image) {
  if (image.empty() || image.channels < 1 || image.channels > 4) return false;
  stbi_write_png_compression_level = 6;  // ~2x faster than the default 8, files ~5% larger
  return stbi_write_png(normalizeFilePath(path).c_str(), image.width, image.height, image.channels,
                        image.pixels.data(), image.width * image.channels) != 0;
}

bool writeJpeg(const std::string& path, const Image8& image, int quality) {
  if (image.empty() || (image.channels != 1 && image.channels != 3)) return false;
  return stbi_write_jpg(normalizeFilePath(path).c_str(), image.width, image.height, image.channels, image.pixels.data(),
                        std::clamp(quality, 1, 100)) != 0;
}

bool writeImage(const std::string& path, const Image8& image, int jpegQuality) {
  const std::string p = normalizeFilePath(path);
  const bool png = p.size() >= 4 && (p.compare(p.size() - 4, 4, ".png") == 0 || p.compare(p.size() - 4, 4, ".PNG") == 0);
  return png || image.channels == 4 ? writePng(path, image) : writeJpeg(path, image, jpegQuality);
}

int parseExifOrientation(const uint8_t* d, size_t n) {
  if (!d || n < 4 || d[0] != 0xFF || d[1] != 0xD8) return 1;  // not a JPEG
  size_t pos = 2;
  while (pos + 4 <= n) {
    if (d[pos] != 0xFF) return 1;
    const uint8_t marker = d[pos + 1];
    if (marker == 0xD9 || marker == 0xDA) return 1;  // end of image / start of scan
    const size_t len = (static_cast<size_t>(d[pos + 2]) << 8) | d[pos + 3];
    if (len < 2 || pos + 2 + len > n) return 1;
    const uint8_t* seg = d + pos + 4;
    const size_t segLen = len - 2;
    if (marker == 0xE1 && segLen >= 14 && seg[0] == 'E' && seg[1] == 'x' && seg[2] == 'i' && seg[3] == 'f' &&
        seg[4] == 0 && seg[5] == 0) {
      const uint8_t* t = seg + 6;  // TIFF header
      const size_t tLen = segLen - 6;
      const bool little = t[0] == 'I' && t[1] == 'I';
      const bool big = t[0] == 'M' && t[1] == 'M';
      if (!little && !big) return 1;
      auto u16 = [&](size_t o) -> uint32_t {
        return little ? (t[o] | (t[o + 1] << 8)) : ((t[o] << 8) | t[o + 1]);
      };
      auto u32 = [&](size_t o) -> uint32_t {
        return little ? (static_cast<uint32_t>(t[o]) | (static_cast<uint32_t>(t[o + 1]) << 8) |
                         (static_cast<uint32_t>(t[o + 2]) << 16) | (static_cast<uint32_t>(t[o + 3]) << 24))
                      : ((static_cast<uint32_t>(t[o]) << 24) | (static_cast<uint32_t>(t[o + 1]) << 16) |
                         (static_cast<uint32_t>(t[o + 2]) << 8) | static_cast<uint32_t>(t[o + 3]));
      };
      if (u16(2) != 42) return 1;
      const size_t ifd = u32(4);
      if (ifd > tLen - 2) return 1;  // not `ifd + 2 > tLen`: that wraps around on 32-bit phones
      const uint32_t entries = u16(ifd);
      for (uint32_t i = 0; i < entries; ++i) {
        const size_t e = ifd + 2 + static_cast<size_t>(i) * 12;
        if (e + 12 > tLen) return 1;
        if (u16(e) == 0x0112) {  // Orientation, type SHORT, value inline
          const uint32_t v = u16(e + 8);
          return (v >= 1 && v <= 8) ? static_cast<int>(v) : 1;
        }
      }
      return 1;
    }
    pos += 2 + len;
  }
  return 1;
}

int readExifOrientation(const std::string& pathOrUrl) {
  FILE* f = std::fopen(normalizeFilePath(pathOrUrl).c_str(), "rb");
  if (!f) return 1;
  std::vector<uint8_t> head(128 * 1024);
  const size_t got = std::fread(head.data(), 1, head.size(), f);
  std::fclose(f);
  return parseExifOrientation(head.data(), got);
}

}  // namespace threed::math
