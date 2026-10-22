// File-level entry points: decode (stb_image) + analyse, and a tiny serial
// work queue so heavy calls never block the JS thread nor spawn a thread each.
#pragma once

#include <condition_variable>
#include <deque>
#include <functional>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

#include "ImageIO.hpp"
#include "ImageMath.hpp"

namespace threed::math {

/// Decodes a JPEG/PNG file straight to 1-channel luma and analyses it.
/// `path` may be a plain path or a `file://` URL.
PhotoMetrics analyzePhotoFile(const std::string& path, int maxDim,
                              const Thresholds& t = Thresholds{});

/// Single background thread executing jobs in FIFO order.
class SerialWorkQueue {
 public:
  SerialWorkQueue();
  ~SerialWorkQueue();
  SerialWorkQueue(const SerialWorkQueue&) = delete;
  SerialWorkQueue& operator=(const SerialWorkQueue&) = delete;

  void enqueue(std::function<void()> job);
  /// Blocks until every job enqueued so far has run (used by tests).
  void drain();

 private:
  void run();
  std::mutex mutex_;
  std::condition_variable cv_;
  std::condition_variable idle_;
  std::deque<std::function<void()>> jobs_;
  bool stopping_ = false;
  bool busy_ = false;
  std::thread worker_;
};

}  // namespace threed::math
