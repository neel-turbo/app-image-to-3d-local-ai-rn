# @threed/native-math — pure C++ Turbo Native Module

All per-photo numeric work runs here, in C++, on a native background thread:

| JS call | C++ work |
|---|---|
| `analyzePhoto(path, 640)` | stb_image decode → luma, box-filter downsample, variance of Laplacian (focus), exposure + clipping, contrast, 64-bit dHash, quality score + issue |
| `compareShots(a, b)` | Hamming distance of two dHashes → `too-similar` / `good` / `too-far` overlap advice |
| `sha256File(path)` | streaming FIPS 180-4 SHA-256 (upload de-duplication / integrity) |
| `coreVersion()` | linkage probe (shown in Profile → About, asserted by Detox) |

```
specs/NativeThreeDMath.ts     codegen spec (host codegenConfig.jsSrcsDir points here)
cpp/core/                     platform-independent maths (C++20, no RN deps)
cpp/module/NativeThreeDMath.* Turbo Module (AsyncPromise + serial work queue)
cpp/tests/                    desktop unit tests + image fixtures
ios/NativeThreeDMathProvider  RCTModuleProvider (iOS registration)
ThreeDMath.podspec            iOS pod (referenced from apps/host/ios/Podfile)
src/                          JS adapter (MathPort) + deterministic fake for Jest/Detox
```

- **Android**: `apps/host/android/app/src/main/jni/CMakeLists.txt` compiles these
  sources into `libappmodules.so`; `OnLoad.cpp` returns the module from `cxxModuleProvider`.
- **iOS**: `pod 'ThreeDMath'` + `codegenConfig.ios.modulesProvider` maps
  `NativeThreeDMath` → `NativeThreeDMathProvider`.
- `pnpm test:native` builds and runs the C++ tests; `pnpm verify:native` also runs
  RN codegen and compiles the Turbo Module against React Native's headers.

stb_image (public domain / MIT, by Sean Barrett) is vendored in `cpp/third_party`.
