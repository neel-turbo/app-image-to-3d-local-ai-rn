# Architecture

ThreeD turns photos taken on a phone into 3D models **without any cloud**: the
phone does capture + per-photo maths natively, your Mac does the heavy
reconstruction locally, and the two talk over your Wi-Fi.

```mermaid
flowchart LR
  subgraph Phone["📱 React Native shell (apps/host) — native binary"]
    Splash["Splash<br/>bootstrap"] --> Home["Home<br/>modes + progress"]
    Home --> Camera["Full-screen camera<br/>guide grid + motion sensors"]
    Home -. tabs .- Profile["Profile mini app<br/>(apps/profile)"]
    Home -. tabs .- Gallery["3D Gallery mini app<br/>(apps/gallery)"]
    Math["C++ Turbo Module<br/>packages/native-math"]
    Vision["Nitro module<br/>packages/native-vision<br/>(Vision / ML Kit, motion)"]
    Store["Redux store<br/>(@threed/store)"]
    Camera --> Math
    Camera --> Vision
  end

  subgraph Mac["💻 Mac (M1 8 GB) — gateway/"]
    GW["ThreeD Gateway<br/>Fastify :8787<br/>pairing · jobs · OTA"]
    OC["Apple Object Capture<br/>(Swift CLI)"]
    Comfy["ComfyUI :8188<br/>Hunyuan3D-2 mini / multi-view"]
    Ollama["Ollama :11434<br/>qwen3.5:4b vision"]
    GW --> OC
    GW --> Comfy
    GW --> Ollama
  end

  Phone <== "LAN: HTTP + WebSocket<br/>mDNS _threed._tcp" ==> GW
  GW -. "signed OTA bundles<br/>(Re.Pack + MF v2)" .-> Profile
  GW -. "signed OTA bundles" .-> Gallery
  Phone -. "anonymous events" .-> Analytics["Firebase Analytics<br/>Datadog RUM"]
```

## Monorepo layout

| Path | What it is |
|---|---|
| `apps/host` | **Shell super app** — the only native binary. Splash, Home (modes, progress, build) and the full-screen camera. Module Federation **host**. Owns every native dependency. |
| `apps/profile` | **Mini app** (MF remote): name, Mac pairing, OTA status, analytics consent, native-core probe. |
| `apps/gallery` | **Mini app** (MF remote): all 3D models, `<model-viewer>` WebView, AR, delete. Injects its own Redux slice at runtime. |
| `packages/contracts` | App ⇄ gateway API types, routes, OTA selection + semver (used by phone **and** Node). |
| `packages/sdk` | The Module Federation shared-dependency contract (`getSharedDependencies`). |
| `packages/theme` / `packages/ui` | Design tokens (colours, gradients) + shared components incl. vector `Icon`, `Gradient`, `IconButton` (singletons, so mini apps always match the shell). |
| `packages/store` | Redux Toolkit store, slices, thunks, persistence, **ports** (interfaces for every adapter). |
| `packages/analytics` | One facade → Firebase Analytics + Datadog RUM; consent; Redux middleware. |
| `packages/ota` | OTA controller (manifest sync, rollback), `<MiniApp>` loader with crash isolation, code-signing hook. |
| `packages/local-link` | Gateway client (HTTP, multipart uploads, WebSocket with backoff, mDNS discovery). |
| `packages/native-math` | **Pure C++ Turbo Native Module** + its C++ unit tests. |
| `packages/native-vision` | **Nitro module** (Swift / Kotlin): subject cut-outs, live object boxes, camera heading + tilt from the motion sensors. |
| `gateway` | Node/Fastify server for the Mac (pairing, jobs, OTA hosting, Ollama/ComfyUI/Object Capture bridges). |
| `native/object-capture-cli` | Swift CLI around `PhotogrammetrySession`. |

## Key decisions (and why)

**1. Re.Pack + Module Federation 2 instead of Metro.** Metro can't load
separately-built bundles at runtime; Re.Pack's `ModuleFederationPluginV2` can.
The shell declares no static remotes — `@threed/ota` registers each mini app at
runtime with `registerRemotes()` from a manifest, so the version can change
without a store release.

**2. Every native module lives in the shell.** App stores forbid downloading
native code, so mini apps only ship JS. All native libraries (VisionCamera,
Firebase, Datadog, WebView, the C++ module…) are in `apps/host/package.json`
and shared as MF **singletons** (`packages/sdk/shared-deps.json`). A Jest test
fails if a native dependency isn't shared or a declared version drifts from
what's installed.

**3. One Redux store for the whole super app.** `@threed/store` is a shared
singleton. The core slices (`user`, `connection`, `capture`, `ota`) are combined
with `combineSlices(...).withLazyLoadedSlices()`, and the Gallery mini app
**injects** its `gallery` slice when its bundle executes (state code-splitting).

**4. Ports & adapters.** Thunks only know interfaces (`MathPort`,
`GatewayPort`, `AnalyticsPort`, `KeyValueStorage`, `DiscoveryPort`). The shell's
composition root (`apps/host/src/services.ts`) picks real adapters; tests and
Detox builds inject fakes. That's why ~480 Jest tests run with no device.

**5. "All calculations native".** Everything numeric runs in C++:
JPEG/PNG decode (stb_image), box-filter downsample, variance-of-Laplacian
focus, exposure/clipping histogram, contrast, 64-bit dHash, Hamming distance
for overlap, streaming SHA-256. It's a *pure C++* Turbo Module, so one
implementation serves iOS and Android, runs on a native background queue
(`AsyncPromise`), and is unit-tested on the desktop. JS only applies policy
(“blurry → reject”).

**6. The phone never talks to Ollama or ComfyUI directly.** Neither has
authentication, and on an 8 GB M1 they can't run at the same time. The gateway:
- authenticates phones (6-digit pairing → random token, stored as SHA-256 hash),
- serialises heavy jobs (one at a time) and **evicts models from unified memory**
  between them (`keep_alive: 0` for Ollama, `POST /free` for ComfyUI),
- refuses AI-assist requests while a 3D job owns the memory (HTTP 409),
- patches ComfyUI workflows (input image, seed, output prefix) by node type.

**7. Three reconstruction paths.**
- *Photo set → Apple Object Capture* (recommended): accurate, metric, textured;
  Swift CLI streams JSON progress (`--sequential`, retried once at high sensitivity
  on failure); OBJ→GLB for Android/`<model-viewer>`, USDZ for iOS AR Quick Look.
  ~1–2 min on an 8 GB M1.
- *4 photos → Hunyuan3D-2 multi-view* (front, left, back, right): the AI sees every
  side. ~35 min on 8 GB (memory-bound), much faster with more memory.
- *1 photo → Hunyuan3D-2 mini*: ~6 min; hidden sides are guessed.

**8. OTA you can trust.**
- Releases are immutable: `ota/bundles/<app>/<version>/<platform>/`.
- Every chunk is RSA-signed by Re.Pack's `CodeSigningPlugin`; the shell verifies
  with `verifyScriptSignature: 'strict'` against `RepackPublicKey` in the binary.
  Re.Pack checks nothing by default, so `packages/ota/src/security.ts` turns it on
  for every script that isn't part of the installed app.
- The manifest only chooses a version. The shell builds the address itself and
  refuses versions below `MINI_APP_MIN_VERSIONS` (old signatures stay valid forever).
- Staged rollouts (deterministic FNV-1a bucket per device+app), `minHostVersion`
  gating, server-side kill switch (`pnpm rollback:miniapp`).
- **On-device auto-rollback**: if a version fails to load *or crashes while
  rendering*, `<MiniApp>` blacklists it on that device and loads the previous
  version from the manifest's `fallbacks` — the shell never goes down.
- Offline launch reuses the last registered versions (Re.Pack caches scripts).
- Apple/Google allow interpreted-code updates that don't change the app's
  purpose; Re.Pack's docs likewise recommend OTA for fixes/tweaks, not new
  features. Ship new capabilities through the stores.

**9. Tracking without PII.** Business milestones only (`shot_analyzed`,
`model_build_succeeded`, `miniapp_load_failed`…), the user's name is never sent,
names/params are sanitised to Firebase's strictest rules, consent switches both
Firebase collection and Datadog `TrackingConsent`. A failing provider can never
crash the app.

**10. Post-processing on the Mac.** AI meshes are welded, oriented, stripped of
floating parts, hole-filled, simplified (meshoptimizer) and given smooth normals,
then coloured from the photo(s) with a depth test so colour never shoots through.
Textures are capped for Android Scene Viewer (separate ≤ 2048 px AR copy when the
viewer keeps 4K). Detail settings follow the Mac's memory (`qualityFor`).

**11. Angle-aware capture.** The phone's motion sensors (Android rotation vector,
iOS CoreMotion) give the camera's heading and tilt. Walking round an object turns
the phone by the same angle, so auto-capture waits for ~30° (90° for 4 photos)
from every photo on the ring at the ring's height. Without sensors it falls back
to framing only. Pure policy lives in `@threed/store` (`orbit.ts`).

A motion sensor can't tell walking 30° round the object from turning 30° on the
spot, and a picture hash can't tell a changed background from a changed viewpoint.
So after each photo `overlap.ts` reads three things together: the angle to the
**nearest** photo, the dHash distance to it (both bounds), and whether the object is
still in the same place and at the same size in the frame.

**12. Security.** See [SECURITY.md](SECURITY.md). Two rules to keep when adding code:
a gateway route is locked unless its matched pattern is in `PUBLIC_ROUTES`, and the
phone's token goes into headers only (`fileSource`); addresses for a WebView or
another app carry a one-model ticket (`modelLinks`).

## Request flow: build a model

1. Home → **Open camera** (full screen) → shutter (or auto-capture at a new angle)
   → VisionCamera writes a JPEG, with the camera's heading/tilt.
2. `processShot` → C++ `analyzePhoto` (+ `sha256File`) on a native thread →
   platform segmentation + C++ cut-out → `compareShots` vs the previous good shot
   → verdict + coaching text.
3. “Build 3D” → `POST /captures` → sequential multipart uploads (gateway
   re-hashes and rejects corrupted or duplicate photos) → `POST /build`.
4. Gateway queue: evict memory → Object Capture or ComfyUI → clean-up + colouring
   → GLB (+USDZ, + AR copy) → `ModelStore` (hashed) → WebSocket `job` events →
   Home progress bar.
5. Gallery refreshes when the job succeeds → WebView loads
   `/viewer/:id` (`<model-viewer>` served locally, works offline).
