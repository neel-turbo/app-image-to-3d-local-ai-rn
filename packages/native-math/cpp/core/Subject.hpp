// "Capture only the object": turns a photo + (optional) ML mask into
// framing statistics and background-free cut-out images.
//
//   photo.jpg ──decode (cached)──┐
//   mask.png (iOS Vision / ML Kit, any size) ──refine──► stats + alpha matte
//              └─ none? ──► segmentClassic() fallback
//   alpha + photo ──► preview.png (transparent, upright, small)
//                 └─► ai.png (centred square on white, for single-photo 3D AI)
#pragma once

#include <string>

#include "Mask.hpp"

namespace threed::math {

struct CutoutOptions {
  int maxSide = 512;            // longest side of the output
  bool square = false;          // pad to a centred square
  bool whiteBackground = false; // composite on white (opaque) instead of transparent
  double padding = 0.12;        // margin around the object, fraction of its larger side
  bool allowUpscale = false;    // enlarge small crops up to maxSide
  int orientation = 1;          // EXIF orientation applied to the output
};

/// Renders the object region of `rgb` with `alpha` (1 channel, any size that
/// covers the whole photo). `objectBox` is the normalised box in stored
/// orientation. Returns RGBA (transparent) or RGB (white background).
Image8 renderCutout(const Image8& rgb, const Image8& alpha, const Box& objectBox, const CutoutOptions& options);

struct SubjectOptions {
  std::string maskPath;        // grayscale PNG from the platform segmenter; "" → C++ fallback
  Box hint;                    // optional object region (normalised)
  bool hintUpright = true;     // hint is in the upright (displayed) frame, e.g. from the live preview
  std::string previewPath;     // "" → skip
  int previewMaxSide = 512;
  std::string aiPath;          // "" → skip
  int aiSize = 1024;
  double padding = 0.12;
  int workingSize = 512;       // long side used for statistics / fallback segmentation
};

struct SubjectResult {
  bool found = false;
  std::string source = "none";  // "mask" | "classic" | "none"
  MaskStats stats;              // upright orientation
  int orientation = 1;
  std::string previewPath;
  std::string aiPath;
  double ms = 0;
  std::string error;            // "" on success
};

SubjectResult processSubjectFile(const std::string& photoPath, const SubjectOptions& options);

}  // namespace threed::math
