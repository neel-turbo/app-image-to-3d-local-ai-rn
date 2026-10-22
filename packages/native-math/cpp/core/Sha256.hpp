// Streaming SHA-256 (FIPS 180-4). Used to fingerprint captured photos so the
// gateway can skip duplicate uploads and so downloads can be verified.
#pragma once

#include <array>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>

namespace threed::math {

class Sha256 {
 public:
  Sha256();
  void update(const uint8_t* data, size_t length);
  void update(const std::string& data) {
    update(reinterpret_cast<const uint8_t*>(data.data()), data.size());
  }
  /// Finalises the digest; the object must not be updated afterwards.
  std::array<uint8_t, 32> digest();
  std::string hexDigest();

  static std::string hash(const std::string& data);

 private:
  void transform(const uint8_t block[64]);
  std::array<uint32_t, 8> state_{};
  std::array<uint8_t, 64> buffer_{};
  uint64_t bitLength_ = 0;
  size_t bufferLength_ = 0;
  bool finalized_ = false;
};

/// Hashes a file in 64 KiB chunks. Returns std::nullopt if it can't be read.
std::optional<std::string> sha256File(const std::string& path);

}  // namespace threed::math
