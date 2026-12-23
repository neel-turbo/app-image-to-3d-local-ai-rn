// Image file I/O for the native core: decode (stb_image), PNG encode
// (stb_image_write), EXIF orientation, and a one-entry decode cache so a photo
// that is analysed and then cut out is only decoded once.
#pragma once

#include <cstddef>
#include <cstdint>
#include <memory>
#include <string>
#include <vector>

namespace threed::math {

/// Interleaved 8-bit image (1 = gray, 3 = RGB, 4 = RGBA), stride == width * channels.
struct Image8 {
  int width = 0;
  int height = 0;
  int channels = 0;
  std::vector<uint8_t> pixels;

  bool empty() const { return width <= 0 || height <= 0 || pixels.empty(); }
  size_t index(int x, int y) const { return (static_cast<size_t>(y) * width + x) * channels; }
  uint8_t* at(int x, int y) { return pixels.data() + index(x, y); }
  const uint8_t* at(int x, int y) const { return pixels.data() + index(x, y); }

  static Image8 make(int w, int h, int c, uint8_t fill = 0) {
    Image8 img;
    img.width = w;
    img.height = h;
    img.channels = c;
    img.pixels.assign(static_cast<size_t>(w) * h * c, fill);
    return img;
  }
};

/// Strips a leading `file://` (and decodes %XX) so native code can fopen it.
std::string normalizeFilePath(const std::string& pathOrUrl);

/// Largest picture we decode: 120 megapixels (a 108 MP phone photo fits; as RGB that
/// is 360 MB). A tiny file can claim any size, so this is checked before allocating.
constexpr long long kMaxPixels = 120'000'000;
constexpr bool isDecodableSize(long long width, long long height) {
  return width > 0 && height > 0 && width <= kMaxPixels / height;
}

/// Decodes a JPEG/PNG into `channels` (1, 3 or 4). Pixels are in the file's
/// stored orientation (EXIF orientation is NOT applied). Empty on failure.
Image8 decodeImageFile(const std::string& path, int channels);

/// Same as decodeImageFile(path, 3) but remembers the most recent decode, so
/// analyzePhoto() followed by processSubject() on the same file decodes once.
/// Keyed by path + size + modification time.
std::shared_ptr<const Image8> decodeRgbCached(const std::string& path);

/// Drops the cached decode (a 12 MP RGB photo is ~36 MB).
void releaseDecodeCache();

/// Writes an 8-bit PNG (1, 3 or 4 channels). Returns false on I/O failure.
bool writePng(const std::string& path, const Image8& image);

/// Writes a baseline JPEG (1 or 3 channels). Returns false on I/O failure.
bool writeJpeg(const std::string& path, const Image8& image, int quality = 92);

/// PNG when the path ends in .png or the image has alpha, JPEG otherwise.
bool writeImage(const std::string& path, const Image8& image, int jpegQuality = 92);

/// EXIF orientation (1..8) of a JPEG held in memory; 1 when absent/invalid.
int parseExifOrientation(const uint8_t* data, size_t size);

/// EXIF orientation of a file (reads the first 128 KB). 1 for PNGs or unknown.
int readExifOrientation(const std::string& path);

}  // namespace threed::math
