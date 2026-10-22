// Fallback object segmentation in plain C++ — used when the phone's ML
// segmenter is unavailable (iOS < 17, Android without Google Play services).
// Works best on the recommended setup (object on a plain or patterned surface
// that differs from it): colour models of "border" vs "centre" pixels in Lab,
// two EM rounds, morphology and subject selection.
#pragma once

#include "Mask.hpp"

namespace threed::math {

struct ClassicSegmentOptions {
  /// Optional region where the object is (e.g. the live detector's box).
  Box hint;
  /// Width of the border band sampled as background, as a fraction of the short side.
  double borderBand = 0.05;
};

/// Returns a binary mask (same size as `rgb`) of the main object, or an all-zero
/// mask when nothing plausible (< 0.5% or > 95% of the image) is found.
Image8 segmentClassic(const Image8& rgb, const ClassicSegmentOptions& options = {});

}  // namespace threed::math
