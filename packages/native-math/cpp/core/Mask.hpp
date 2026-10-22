// Mask maths for "capture only the object": resampling, morphology, connected
// components, hole filling, framing statistics and EXIF-orientation mapping.
// Masks are Image8 with 1 channel: 0 = background, 255 = object.
#pragma once

#include <vector>

#include "ImageIO.hpp"

namespace threed::math {

/// Normalised rectangle (0..1 of the image's width/height).
struct Box {
  double x = 0, y = 0, width = 0, height = 0;
  bool valid() const { return width > 0 && height > 0; }
  double cx() const { return x + width / 2; }
  double cy() const { return y + height / 2; }
};

struct MaskStats {
  bool found = false;
  double areaFraction = 0;       // object pixels / all pixels
  Box box;                       // tight bounding box of the object
  double centerX = 0.5;          // centroid
  double centerY = 0.5;
  bool touchesLeft = false;      // object reaches that image edge => it is cut off
  bool touchesRight = false;
  bool touchesTop = false;
  bool touchesBottom = false;
  int components = 0;            // separate significant blobs in the raw mask
};

/// Area-average downsample (exact fractional coverage) when shrinking,
/// bilinear when enlarging. Any channel count.
Image8 resizeImage(const Image8& src, int width, int height);

/// Bilinear sample of channel `c` at continuous pixel coords (x, y), clamped.
double sampleBilinear(const Image8& img, double x, double y, int c);

/// >= t -> 255, else 0.
Image8 thresholdMask(const Image8& gray, int t = 128);

/// Square-structuring-element morphology (separable max/min), radius r.
Image8 dilateMask(const Image8& bin, int r);
Image8 erodeMask(const Image8& bin, int r);
/// Box blur (radius r) — softens a binary mask into an alpha matte.
Image8 blurMask(const Image8& gray, int r);

struct Component {
  int area = 0;
  int minX = 0, minY = 0, maxX = 0, maxY = 0;
  double sumX = 0, sumY = 0;
};

/// 4-connected labelling of non-zero pixels. labels[i] = component index or -1.
std::vector<Component> labelComponents(const Image8& bin, std::vector<int>& labels);

/// Keeps the subject: the largest blob closest to the centre (or inside
/// `hint` when given), plus big pieces that overlap it (e.g. a handle the
/// segmenter split off). Specks and unrelated objects are removed.
/// `significant` receives how many blobs >= 0.5% of the image there were.
Image8 selectSubject(const Image8& bin, const Box* hint, int* significant = nullptr);

/// Fills enclosed background regions smaller than `maxHoleFraction` of the
/// object area (keeps real openings such as a mug handle's).
void fillHoles(Image8& bin, double maxHoleFraction);

/// Statistics of a binary mask, in the mask's own (stored) orientation.
/// `edgeMargin` is the fraction of width/height that counts as "touching".
MaskStats measureMask(const Image8& bin, double edgeMargin = 0.01);

/// EXIF orientation (1..8) maps stored pixels to the upright view. These map
/// normalised points / boxes / stats from stored to upright coordinates.
void orientPoint(double x, double y, int orientation, double& u, double& v);
Box orientBox(const Box& stored, int orientation);
MaskStats orientStats(const MaskStats& stored, int orientation);

/// Physically rotates/flips pixels so the result is upright.
Image8 applyOrientation(const Image8& img, int orientation);

}  // namespace threed::math
