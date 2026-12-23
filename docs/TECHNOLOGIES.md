# Technologies

Every technology ThreeD uses, grouped by where it runs, with the reason it's there.
Versions are pinned once for the whole repo in [`pnpm-workspace.yaml`](../pnpm-workspace.yaml)
(the `catalog:` section) so the shell and the mini apps always agree.

- [At a glance](#at-a-glance)
- [Phone app: framework and build](#phone-app-framework-and-build)
- [Phone app: screens, state and storage](#phone-app-screens-state-and-storage)
- [Phone app: camera and on-device vision](#phone-app-camera-and-on-device-vision)
- [Phone app: native code (C++, Swift, Kotlin)](#phone-app-native-code-c-swift-kotlin)
- [Phone app: 3D viewing, AR and sharing](#phone-app-3d-viewing-ar-and-sharing)
- [Phone app: over-the-air updates](#phone-app-over-the-air-updates)
- [Phone app: analytics and monitoring](#phone-app-analytics-and-monitoring)
- [Mac gateway (server)](#mac-gateway-server)
- [Local AI and 3D engines (on the Mac)](#local-ai-and-3d-engines-on-the-mac)
- [Phone ⇄ Mac connection](#phone--mac-connection)
- [Testing](#testing)
- [Tooling and platforms](#tooling-and-platforms)
- [Our own packages](#our-own-packages)

---

## At a glance

| Layer | Main technologies |
|---|---|
| Languages | TypeScript, C++20, Swift, Kotlin, a little Python (ComfyUI) |
| Phone app | React Native 0.87 (New Architecture), React 19 |
| Splitting the app into mini apps | Re.Pack 5 (Rspack) + Module Federation 2 |
| State | Redux Toolkit + React Redux |
| Camera | VisionCamera 5 (Nitro) |
| On-device vision | Apple Vision (iOS), Google ML Kit (Android), our own C++ maths |
| 3D viewer / AR | Google `<model-viewer>` in a WebView, AR Quick Look (iOS), Scene Viewer (Android) |
| Mac server | Node.js + Fastify |
| AI on the Mac | Ollama (Qwen 3.5 vision model), ComfyUI (Hunyuan3D-2) |
| Photogrammetry | Apple Object Capture (RealityKit `PhotogrammetrySession`) |
| Tracking | Firebase Analytics, Datadog RUM |
| Tests | Jest, React Native Testing Library, Detox, a small C++ test runner |

---

## Phone app: framework and build

| Technology | Version | Used for |
|---|---|---|
| [React Native](https://reactnative.dev) | 0.87.1 | The iOS and Android app (New Architecture: Fabric + TurboModules). |
| [React](https://react.dev) | 19.2.8 | UI components. |
| [TypeScript](https://www.typescriptlang.org) | 6.x | All JavaScript code in the repo is typed. |
| [Re.Pack](https://re-pack.dev) | 5.4.2 | Bundler for React Native, used **instead of Metro** because it can load separately built bundles at runtime. |
| [Rspack](https://rspack.dev) | 2.2.6 | The fast (Rust) bundler under Re.Pack. |
| [Module Federation 2](https://module-federation.io) (`@module-federation/enhanced`) | 2.9.1 | Lets the shell app load the Profile and Gallery **mini apps** at runtime and share libraries with them as singletons. |
| Babel + SWC helpers | 7.29 / 0.5 | Code transforms for React Native. |
| [react-native-bootsplash](https://github.com/zoontek/react-native-bootsplash) | 7.3.4 | Native splash screen. |
| [react-native-svg](https://github.com/software-mansion/react-native-svg) | 15.15.5 | Draws the vector icons and the gradients (buttons, headers, tab icons, progress bars). |
| [Lucide icons](https://lucide.dev) (`lucide-react-native`) | 1.52.0 | The app's icon set (Home, Gallery, Profile, camera controls…), via `@threed/ui`'s `Icon`. |

## Phone app: screens, state and storage

| Technology | Version | Used for |
|---|---|---|
| [React Navigation](https://reactnavigation.org) (native, native-stack, bottom-tabs) | 7.x | Tabs (Capture / Gallery / Profile) and screen stacks. |
| react-native-screens | 4.28.0 | Native screen containers for navigation. |
| react-native-safe-area-context | 5.10.0 | Keeps content clear of notches and system bars. |
| [Redux Toolkit](https://redux-toolkit.js.org) | 2.13.0 | One global store; mini apps inject their own slices when they load. |
| React Redux | 9.3.0 | Connects screens to the store. |
| [AsyncStorage](https://react-native-async-storage.github.io/async-storage/) | 3.1.1 | Saves settings and state between launches. |
| [react-native-keychain](https://github.com/oblador/react-native-keychain) | 11.0.0 | Keeps the pairing token in the iOS Keychain / Android Keystore. |

## Phone app: camera and on-device vision

| Technology | Platform | Used for |
|---|---|---|
| [VisionCamera](https://react-native-vision-camera.com) | 5.2.3, both | Camera preview, taking photos, live frame outputs. Built on Nitro. |
| CameraX (`androidx.camera`) | Android | The Android camera stack under VisionCamera. |
| AVFoundation | iOS | The iOS camera stack; also live "salient object" boxes for framing guidance. |
| Apple Vision (`VNGenerateForegroundInstanceMaskRequest`, saliency) | iOS | Cuts the object out of the photo (subject segmentation) and finds it in the frame. |
| [Google ML Kit](https://developers.google.com/ml-kit) Object Detection 17.0.2 | Android | Live box around the object while framing. |
| ML Kit Subject Segmentation 16.0.0-beta1 (Play Services) | Android | Cuts the object out of the photo. |
| Motion sensors: Android rotation vector (`TYPE_GAME_ROTATION_VECTOR`), iOS CoreMotion | both | Which way the camera points (heading + tilt), for angle-aware auto-capture and the live dial. |
| [Nitro Modules](https://nitro.margelo.com) + Nitrogen | 0.37.1, both | Fast typed native modules (our `native-vision` module and VisionCamera). |
| react-native-nitro-image | 0.15.2 | Passes images between native modules without copying. |

## Phone app: native code (C++, Swift, Kotlin)

| Technology | Where | Used for |
|---|---|---|
| **C++20 Turbo Native Module** | `packages/native-math` | All photo maths on both platforms from one code base: JPEG/PNG decode, sharpness (variance of Laplacian), exposure histogram, contrast, 64-bit dHash and overlap between shots, streaming SHA-256. Runs on a background thread. |
| [stb_image / stb_image_write](https://github.com/nothings/stb) | C++ | Image decoding/encoding inside the C++ module (no extra dependencies). |
| CMake | Android + desktop tests | Builds the C++ module for Android (NDK) and runs its tests on the Mac. |
| CocoaPods (`ThreeDMath.podspec`, `ThreeDVision.podspec`) | iOS | Builds the native modules into the iOS app. |
| Swift | iOS + Mac | `native-vision` on iOS, and the Object Capture command-line tool on the Mac. |
| Kotlin 2.2 | Android | `native-vision` on Android and the `IntentLauncher` module that opens AR in Scene Viewer. |
| React Native Codegen | both | Generates the TurboModule bindings from the TypeScript spec. |

## Phone app: 3D viewing, AR and sharing

| Technology | Version | Used for |
|---|---|---|
| [react-native-webview](https://github.com/react-native-webview/react-native-webview) | 14.0.1 | Shows the gateway's 3D viewer page inside the Gallery. |
| [Google `<model-viewer>`](https://modelviewer.dev) | 4.4.0 (served by the gateway) | Orbit, zoom and view presets for `.glb` models. Served locally, so it works offline. |
| [three.js](https://threejs.org) | 0.183.2 | The 3D engine `<model-viewer>` is built on. |
| AR Quick Look | iOS | "View in AR" with the `.usdz` file. |
| [Scene Viewer](https://developers.google.com/ar/develop/scene-viewer) (Google app + ARCore) | Android | "View in AR" with the `.glb` file. |
| [react-native-share](https://react-native-share.github.io/react-native-share/) | 12.3.1 | System share sheet (AirDrop, WhatsApp, Mail…). |
| [react-native-image-picker](https://github.com/react-native-image-picker/react-native-image-picker) | 8.2.1 | "Choose from gallery": the system photo picker (PHPicker on iOS, Photo Picker on Android), no storage permission; converts HEIC to JPEG. |
| [@dr.pogodin/react-native-fs](https://github.com/birdofpreyru/react-native-fs) | 2.40.3 | Downloads model files into the app cache before sharing. |

## Phone app: over-the-air updates

| Technology | Used for |
|---|---|
| Re.Pack `ScriptManager` + Module Federation `registerRemotes()` | Downloads and starts mini app bundles at runtime from a manifest. |
| Re.Pack `CodeSigningPlugin` (RSA + JWT) | Every bundle is signed on release and verified on the phone (`verifyScriptSignature: 'strict'`). |
| semver | Picks the right mini app version for the installed shell (`minHostVersion`). |
| FNV-1a hashing | Stable per-device bucket for staged rollouts (e.g. 20 % of phones). |

## Phone app: analytics and monitoring

| Technology | Version | Used for |
|---|---|---|
| [Firebase Analytics](https://rnfirebase.io/analytics/usage) (`@react-native-firebase/app`, `/analytics`) | 26.4.0 | Product events (e.g. `model_build_succeeded`). No personal data. |
| [Datadog RUM](https://docs.datadoghq.com/real_user_monitoring/reactnative/) (`@datadog/mobile-react-native`, `/mobile-react-navigation`) | 3.10.0 | Crashes, errors, screen performance. |

Both sit behind one facade (`@threed/analytics`), honour the user's consent switch, and never crash the app if they fail.

---

## Mac gateway (server)

The `gateway/` folder is a small Node.js server that runs on your Mac.

| Technology | Version | Used for |
|---|---|---|
| [Node.js](https://nodejs.org) | 22.13+ or 24.3+ | Runtime. |
| [tsx](https://tsx.is) | 4.23 | Runs TypeScript directly, with watch mode in development. |
| [Fastify](https://fastify.dev) | 5.12.10 | HTTP API (pairing, uploads, jobs, models, OTA). |
| @fastify/multipart | 10.1.10 | Photo uploads. |
| @fastify/static | 11.0.0 | Serves models, the viewer page and OTA bundles. |
| @fastify/websocket + ws | 11.3.8 / 8.23.4 | Live job progress to the phone. |
| [bonjour-service](https://github.com/onlxltd/bonjour-service) | 1.4.4 | Advertises the Mac as `_threed._tcp` so phones find it on Wi-Fi. |
| [obj2gltf](https://github.com/CesiumGS/obj2gltf) | 3.2.0 | Converts Object Capture's OBJ output to `.glb`. |
| macOS `sips` | built in | Shrinks large textures (so Android AR keeps colours) and reads photos to colour single-photo models. |
| [meshoptimizer](https://github.com/zeux/meshoptimizer) (WASM) | 1.3.0 | Simplifies AI meshes without visible loss. |
| Our GLB tools (`gateway/src/util/glb*.ts`, `meshCleanup.ts`) | — | Reads/writes binary glTF: texture shrinking, mesh clean-up (weld, floaters, holes, smooth normals) and colours projected from one or four photos with a depth test. |
| semver | 7.8.6 | OTA version checks. |

## Local AI and 3D engines (on the Mac)

| Technology | Used for | Notes |
|---|---|---|
| [Ollama](https://ollama.com) | Runs the vision model that looks at a photo and gives capture tips. | Port 11434, localhost only. |
| **Qwen 3.5 4B** (`qwen3.5:4b`) | Default vision LLM; answers in strict JSON. | `qwen3.5:2b` for low memory. |
| [ComfyUI](https://www.comfy.org) | Runs the single-photo → 3D workflow. | Port 8188 (or 8000 for ComfyUI Desktop). Python + PyTorch (MPS on Apple Silicon). |
| **Hunyuan3D-2 mini** (Tencent) | AI model that makes a 3D shape from one photo. | Shape only; the gateway colours it from the photo. Full v2 / 2.1 also detected. |
| **Hunyuan3D-2 multi-view** (turbo) | Makes a 3D shape from four photos (front, left, back, right). | Optional, 4.9 GB, ~7 GB memory. Used by "4 photos (AI)". |
| **Apple Object Capture** (RealityKit `PhotogrammetrySession`) | Builds an accurate, textured model from a set of photos. | Wrapped in our Swift CLI `native/object-capture-cli` (macOS 14+, Swift 5.9). Outputs USDZ + OBJ. |

## Phone ⇄ Mac connection

| Technology | Used for |
|---|---|
| HTTP (REST) over your Wi-Fi | Every request from phone to Mac (port 8787). |
| WebSocket | Live progress of 3D builds, with automatic reconnect. |
| mDNS / Bonjour ([react-native-zeroconf](https://github.com/balthazar/react-native-zeroconf) 0.17.6) | "Find Macs on this Wi-Fi". |
| 6-digit pairing code → random token (stored as SHA-256) | Only paired phones can use the gateway. |
| `adb reverse` | Development on Android over USB. |

No cloud service is involved in building models.

---

## Testing

| Technology | Version | Used for |
|---|---|---|
| [Jest](https://jestjs.io) | 29.7 | Unit and integration tests for packages, apps and the gateway. |
| [React Native Testing Library](https://callstack.github.io/react-native-testing-library/) | 14.1.0 | Rendering screens and pressing buttons in tests. |
| ts-jest / babel-jest | 29 | Runs TypeScript tests. |
| [Detox](https://wix.github.io/Detox/) | 20.51.4 | End-to-end tests on simulators/emulators with real OTA downloads. |
| MiniTest (our header-only C++ runner) + CTest | — | C++ tests for the native maths (`pnpm test:native`). |

## Tooling and platforms

| Tool | Version | Why |
|---|---|---|
| [pnpm](https://pnpm.io) workspaces + catalogs | 10.28 | Monorepo; one version of every dependency. |
| Xcode | 16+ | iOS build, Swift CLI. |
| CocoaPods (via Bundler / Ruby) | — | iOS native dependencies. |
| Android Studio, SDK 37 (target 36, min 24), NDK 27.1, CMake | — | Android build, including the C++ module. |
| Gradle + Kotlin Gradle plugin | Kotlin 2.2.0 | Android build. |
| ssh-keygen / OpenSSL (`scripts/gen-codesign-keys.sh`) | — | 4096-bit RSA keys for signing OTA bundles. |
| macOS | 14 Sonoma+ on Apple Silicon | Required by Object Capture; an M1 with 8 GB is enough. |

---

## Our own packages

The repo's own building blocks, all in TypeScript unless noted.

| Package | What it does |
|---|---|
| `apps/host` | The shell app (the only native binary): splash, capture screen, tab bar; loads the mini apps. |
| `apps/profile` | Mini app: your name, Mac pairing, updates, privacy. |
| `apps/gallery` | Mini app: your 3D models, viewer, AR, share, delete. |
| `packages/contracts` | Shared types for the phone ⇄ Mac API and OTA rules. |
| `packages/sdk` | The list of libraries the shell shares with mini apps. |
| `packages/theme` / `packages/ui` | Colours, spacing, fonts and shared components. |
| `packages/store` | The Redux store, slices and the interfaces ("ports") for native features. |
| `packages/analytics` | One API for Firebase + Datadog. |
| `packages/ota` | Over-the-air loading, rollout and automatic rollback of mini apps. |
| `packages/local-link` | Talks to the Mac gateway (HTTP, uploads, WebSocket, discovery). |
| `packages/native-math` | C++ photo-maths TurboModule. |
| `packages/native-vision` | Object detection and cut-outs (Swift / Kotlin, Nitro). |
| `gateway` | The Mac server. |
| `native/object-capture-cli` | Swift command-line wrapper around Apple Object Capture. |
