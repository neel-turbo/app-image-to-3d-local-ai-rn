#!/usr/bin/env bash
# CI checks for the native code that can run without Xcode/Gradle:
#   1. runs React Native codegen on packages/native-math/specs (same as the app build)
#   2. compiles NativeThreeDMath.cpp + the C++ core against React Native's real headers
#   3. native-vision: the committed Nitro bindings match the spec, and the
#      generated C++ compiles against the real Nitro + VisionCamera headers
#   4. builds + runs the C++ unit tests of the math core
# (Swift/Kotlin are compiled by Xcode/Gradle on your Mac — not checked here.)
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="$(mktemp -d)"
RN=node_modules/react-native
RNC=$RN/ReactCommon

echo "▶ codegen"
node node_modules/@react-native/codegen/lib/cli/combine/combine-js-to-schema-cli.js "$OUT/schema.json" packages/native-math/specs
node $RN/scripts/generate-specs-cli.js --platform android --schemaPath "$OUT/schema.json" --outputDir "$OUT/android" --libraryName ThreeDMathSpecs --javaPackageName dev.threed.math >/dev/null
GEN="$OUT/android/jni/react/renderer/components/ThreeDMathSpecs"
test -f "$GEN/ThreeDMathSpecsJSI.h"

echo "▶ compile Turbo Module against React Native headers"
# folly::dynamic is pulled in by bridging headers but unused by this module; stub it for a header-only check.
mkdir -p "$OUT/stubs/folly" && printf '#pragma once\nnamespace folly { class dynamic {}; }\n' > "$OUT/stubs/folly/dynamic.h"
${CXX:-clang++} -std=c++20 -fsyntax-only -Wall -Wextra -I"$OUT/stubs" -I"$GEN" -I$RNC -I$RNC/jsi -I$RNC/callinvoker -I$RNC/react/nativemodule/core \
  packages/native-math/cpp/module/NativeThreeDMath.cpp
# Every core source must compile for the app targets too (same flags as the module).
for f in packages/native-math/cpp/core/*.cpp; do
  ${CXX:-clang++} -std=c++20 -fsyntax-only -Wall -Wextra "$f"
done

echo "▶ native-vision: Nitro bindings are up to date with the spec"
(cd packages/native-vision && npx nitrogen --log-level error --out "$OUT/nitrogen" >/dev/null)
diff -r -x .gitattributes "$OUT/nitrogen" packages/native-vision/nitrogen/generated >/dev/null || {
  echo "✗ packages/native-vision/nitrogen/generated is stale — run: pnpm --filter @threed/native-vision specs"; exit 1; }

echo "▶ native-vision: generated C++ compiles against Nitro + VisionCamera headers"
INC="$OUT/inc"; mkdir -p "$INC/NitroModules" "$INC/VisionCamera"
find node_modules/react-native-nitro-modules/cpp -name '*.hpp' -o -name '*.h' | while read -r f; do ln -sf "$PWD/$f" "$INC/NitroModules/$(basename "$f")"; done
for f in node_modules/react-native-vision-camera/nitrogen/generated/shared/c++/*.hpp; do ln -sf "$PWD/$f" "$INC/VisionCamera/$(basename "$f")"; done
${CXX:-clang++} -std=c++20 -fsyntax-only -I"$OUT/stubs" -I"$INC" -I"$INC/NitroModules" -I"$INC/VisionCamera" -I$RNC -I$RNC/jsi -I$RNC/callinvoker \
  -Ipackages/native-vision/nitrogen/generated/shared/c++ packages/native-vision/nitrogen/generated/shared/c++/HybridThreeDVisionSpec.cpp

echo "▶ C++ unit tests"
cmake -S packages/native-math -B packages/native-math/build -DTHREED_BUILD_TESTS=ON >/dev/null
cmake --build packages/native-math/build >/dev/null
ctest --test-dir packages/native-math/build --output-on-failure
echo "✅ native module verified"
