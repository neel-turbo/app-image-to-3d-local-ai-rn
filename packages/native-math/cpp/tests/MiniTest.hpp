// Dependency-free test harness so `pnpm test:native` works offline on any
// machine with a C++20 compiler + CMake (no GoogleTest download needed).
#pragma once

#include <cmath>
#include <functional>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

namespace minitest {

struct Case {
  std::string name;
  std::function<void()> fn;
};

inline std::vector<Case>& registry() {
  static std::vector<Case> cases;
  return cases;
}

struct Failure {
  std::string message;
};

struct Registrar {
  Registrar(const char* name, std::function<void()> fn) { registry().push_back({name, std::move(fn)}); }
};

inline int runAll() {
  int failed = 0;
  for (const auto& c : registry()) {
    try {
      c.fn();
      std::cout << "  ✓ " << c.name << "\n";
    } catch (const Failure& f) {
      ++failed;
      std::cout << "  ✗ " << c.name << "\n      " << f.message << "\n";
    } catch (const std::exception& e) {
      ++failed;
      std::cout << "  ✗ " << c.name << "\n      unexpected exception: " << e.what() << "\n";
    }
  }
  std::cout << "\n" << (registry().size() - failed) << " passed, " << failed << " failed, "
            << registry().size() << " total\n";
  return failed == 0 ? 0 : 1;
}

}  // namespace minitest

#define MT_CAT2(a, b) a##b
#define MT_CAT(a, b) MT_CAT2(a, b)
#define TEST(name)                                                                  \
  static void MT_CAT(test_fn_, __LINE__)();                                         \
  static minitest::Registrar MT_CAT(test_reg_, __LINE__)(name, &MT_CAT(test_fn_, __LINE__)); \
  static void MT_CAT(test_fn_, __LINE__)()

#define EXPECT(cond)                                                                 \
  do {                                                                               \
    if (!(cond)) {                                                                   \
      std::ostringstream os;                                                         \
      os << __FILE__ << ":" << __LINE__ << " expected: " #cond;                      \
      throw minitest::Failure{os.str()};                                             \
    }                                                                                \
  } while (0)

#define EXPECT_EQ(a, b)                                                              \
  do {                                                                               \
    const auto& va = (a);                                                            \
    const auto& vb = (b);                                                            \
    if (!(va == vb)) {                                                               \
      std::ostringstream os;                                                         \
      os << __FILE__ << ":" << __LINE__ << " " #a " == " #b " (got " << va << " vs " << vb << ")"; \
      throw minitest::Failure{os.str()};                                             \
    }                                                                                \
  } while (0)

#define EXPECT_NEAR(a, b, eps)                                                       \
  do {                                                                               \
    const double va = (a), vb = (b);                                                 \
    if (std::fabs(va - vb) > (eps)) {                                                \
      std::ostringstream os;                                                         \
      os << __FILE__ << ":" << __LINE__ << " |" #a " - " #b "| <= " #eps " (got " << va << " vs " << vb << ")"; \
      throw minitest::Failure{os.str()};                                             \
    }                                                                                \
  } while (0)
