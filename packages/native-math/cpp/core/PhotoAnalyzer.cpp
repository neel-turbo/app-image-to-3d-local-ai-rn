#include "PhotoAnalyzer.hpp"


#include "ImageIO.hpp"

namespace threed::math {

PhotoMetrics analyzePhotoFile(const std::string& path, int maxDim, const Thresholds& t) {
  // Decoded once as RGB and cached: processSubject() on the same photo reuses it.
  const auto rgb = decodeRgbCached(path);
  if (!rgb || rgb->empty()) {
    PhotoMetrics unreadable;
    assess(unreadable, t);
    return unreadable;
  }
  return analyzeBuffer(rgb->pixels.data(), rgb->width, rgb->height, rgb->width * 3, 3, maxDim, t);
}

SerialWorkQueue::SerialWorkQueue() : worker_([this] { run(); }) {}

SerialWorkQueue::~SerialWorkQueue() {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    stopping_ = true;
  }
  cv_.notify_all();
  if (worker_.joinable()) worker_.join();
}

void SerialWorkQueue::enqueue(std::function<void()> job) {
  {
    std::lock_guard<std::mutex> lock(mutex_);
    jobs_.push_back(std::move(job));
  }
  cv_.notify_one();
}

void SerialWorkQueue::drain() {
  std::unique_lock<std::mutex> lock(mutex_);
  idle_.wait(lock, [this] { return jobs_.empty() && !busy_; });
}

void SerialWorkQueue::run() {
  for (;;) {
    std::function<void()> job;
    {
      std::unique_lock<std::mutex> lock(mutex_);
      cv_.wait(lock, [this] { return stopping_ || !jobs_.empty(); });
      if (stopping_ && jobs_.empty()) return;
      job = std::move(jobs_.front());
      jobs_.pop_front();
      busy_ = true;
    }
    try {
      job();
    } catch (...) {
      // Jobs report their own errors through their promise; never kill the worker.
    }
    {
      std::lock_guard<std::mutex> lock(mutex_);
      busy_ = false;
    }
    idle_.notify_all();
  }
}

}  // namespace threed::math
