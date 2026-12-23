# Step-by-step setup

Everything runs on your own hardware: an **Apple Silicon Mac (M1 8 GB is
enough)** and an **iPhone or Android phone** on the same Wi-Fi.

Versions this repo is pinned to (verified October 2026): React Native 0.87.1,
React 19.2.8, Re.Pack 5.4.2 (Rspack 2.2.6), Module Federation 2.9.1,
VisionCamera 5.2.3, Redux Toolkit 2.13, React Native Firebase 26.4,
Datadog RN SDK 3.10, Detox 20.51.

---

## Step 0 — Prerequisites on the Mac

| Tool | Version | Why |
|---|---|---|
| macOS | 14 Sonoma or newer | Object Capture + Swift CLI |
| Xcode | 16+ (with iOS Simulator) | iOS build, Swift CLI |
| Node.js | 22.13+ or 24.3+ | React Native 0.87 requirement |
| pnpm | 10+ (`npm i -g pnpm`) | workspaces + catalogs |
| CocoaPods / Ruby | via `bundle install` in `apps/host` | iOS pods |
| Android Studio | with SDK 37, NDK 27.1.12297006, CMake | Android build (C++ module) |
| Ollama | latest | local vision LLM |
| ComfyUI | latest (optional) | single-photo → 3D |

## Step 1 — Install the monorepo

```bash
unzip threed-superapp.zip && cd threed-superapp
pnpm install
pnpm test          # ~480 Jest tests, should be green
pnpm test:native   # 41 C++ tests for the native math core
```

## Step 2 — Local AI on the Mac

### 2a. Ollama — which model to download

```bash
brew install ollama        # or the app from ollama.com
ollama serve               # if the app isn't running
ollama pull qwen3.5:4b     # ← recommended for an 8 GB M1 (≈3.3–4 GB, vision + JSON output)
```

- **qwen3.5:4b** is the default the gateway uses (`OLLAMA_MODEL`). It looks at
  one photo, names the object and answers in structured JSON. There is a separate
  prompt and JSON schema for each mode (`gateway/src/services/assistPrompt.ts`):
  - *Single photo:* is this photo a good input for Hunyuan3D-2 (whole object in frame,
    nothing covering it, a three-quarter view, standing out from the background,
    not glass/chrome/thin wires)? It returns the view angle, issues, a verdict and up to 3 tips.
  - *Photo set (3 rings × 12):* the latest photo, with its ring and shot number, checked
    for what photogrammetry needs (texture, matte surface, a textured table, a calm
    background, soft light, a still object), plus tips for the current ring.
  The phone also sends what it measured itself (sharpness, exposure, object size, cut-off
  edges). The model is told these are exact. The gateway then removes tips that
  contradict them, adds measured issues, and makes the verdict match the issues.
  Decoding is deterministic (temperature 0, fixed seed), so the same photo gets the same advice.
- Short on memory? `ollama pull qwen3.5:2b` (≈2.7–3.1 GB) and start the gateway
  with `OLLAMA_MODEL=qwen3.5:2b`.
- Avoid `gemma4:e2b/e4b` (4.6–9.5 GB) and anything 9B+ on 8 GB — the 3D engines
  need that memory.
- The gateway unloads the model (`keep_alive: 0`) before every 3D job and
  refuses AI requests while a job runs, so they never fight for memory.

**How the connection works:** the phone never talks to Ollama. It calls the
gateway on your Mac (`http://<mac-ip>:8787`), and the gateway calls Ollama on
`http://127.0.0.1:11434`. So Ollama needs no extra setup: just keep it running
on the same Mac as the gateway, and leave it on localhost (it has no password).

Check it before going further:

```bash
curl http://127.0.0.1:11434/api/version      # {"version":"…"}  → Ollama is running
ollama list                                  # qwen3.5:4b must be in the list
ollama run qwen3.5:4b "Say hi in 3 words"    # first answer takes 10–60 s (model loads)
pnpm check-setup                             # checks Ollama, the model, ComfyUI, Object Capture, gateway, LAN
```

- `address already in use` from `ollama serve` → the Ollama app is already running. That's fine.
- Ollama on **another computer** (e.g. a PC with a GPU): on that machine start it
  with `OLLAMA_HOST=0.0.0.0:11434 ollama serve` (Windows: set `OLLAMA_HOST` as a
  user environment variable, then restart Ollama) and allow port 11434 in its
  firewall. On the Mac: `OLLAMA_URL=http://<pc-ip>:11434 pnpm gateway`. Only do
  this on a trusted home network.

### 2b. Apple Object Capture CLI (photo set → 3D, recommended)

```bash
cd native/object-capture-cli
swift build -c release
.build/release/ObjectCaptureCLI --help
cd ../..
```

The gateway finds it at `native/object-capture-cli/.build/release/ObjectCaptureCLI`
(override with `OBJECT_CAPTURE_BIN`). On 8 GB keep `OBJECT_CAPTURE_DETAIL=medium`
(or `reduced`).

### 2c. ComfyUI (single photo → 3D, optional / experimental on 8 GB)

1. Install ComfyUI: the **ComfyUI Desktop** app for macOS (listens on `127.0.0.1:8000`), or
   `git clone https://github.com/comfyanonymous/ComfyUI` + `pip install -r requirements.txt` in a
   venv with PyTorch for MPS (listens on `127.0.0.1:8188`). The gateway tries both ports.
   Use a recent version: the Hunyuan3D nodes are built in.
2. Download the **Hunyuan3D-2 mini** shape model (best for an 8 GB Mac):
   `https://huggingface.co/tencent/Hunyuan3D-2mini/blob/main/hunyuan3d-dit-v2-mini/model.fp16.safetensors`
   → put it in `<ComfyUI folder>/models/checkpoints/` (ComfyUI Desktop default:
   `~/Documents/ComfyUI/models/checkpoints`) and rename it:
   ```bash
   mv model.fp16.safetensors hunyuan3d-dit-v2-mini_fp16.safetensors
   ```
   Renaming is optional: the gateway opens the file's header, sees which model it is
   (mini, full v2, 2.1, or a 2D model such as SD 1.5 that can't make meshes) and picks the
   right one with the right settings (mini: 512 latent tokens, full: 3072). It also never
   picks a multi-view (`-mv`) model, which needs four photos.
   - 16 GB+ Mac: the full model `hunyuan3d-dit-v2_fp16.safetensors` (4.9 GB) from
     `huggingface.co/Comfy-Org/hunyuan3D_2.0_repackaged` (`split_files/`) is a bit more detailed.
     With several installed, the gateway uses mini on ≤ 16 GB Macs and the full model above that
     (`COMFYUI_PREFER_MINI=0/1` overrides; `COMFYUI_CHECKPOINT=<file>` forces one).
3. Start ComfyUI **on localhost only** (the gateway is the only client; ComfyUI has no auth).
   Desktop: just open the app. Git install:
   ```bash
   python main.py --listen 127.0.0.1 --port 8188
   ```
4. Check it: `pnpm check-setup` → section 3 shows the model it will use, e.g.
   `✅ Model: model.fp16.safetensors — Hunyuan3D-2 mini (checked inside the file, …), 512 latent tokens`.
5. The gateway ships `gateway/workflows/hunyuan3d-image-to-mesh.api.json`, built from
   ComfyUI's official Hunyuan3D template (LoadImage → CLIPVisionEncode →
   Hunyuan3Dv2Conditioning → KSampler → VAEDecodeHunyuan3D → VoxelToMesh → SaveGLB).
   The phone sends the **cut-out** of the object, centred on white with a 15 % border — the input
   Hunyuan3D was trained on. To use your own graph: in ComfyUI, *Workflow → Export (API)*, save it
   into `gateway/workflows/` and set `COMFYUI_WORKFLOW=<file>`. Title your input node
   `THREED_INPUT` and output node `THREED_OUTPUT` (or keep LoadImage/SaveGLB).
6. Out of memory on 8 GB? Close other apps first, then lower the detail without editing JSON:
   `COMFYUI_OCTREE=192 pnpm gateway` (or 128). `COMFYUI_STEPS` / `COMFYUI_CFG` override the sampler.
7. **Optional — "4 photos (AI)" (multi-view):** the AI sees the front, both sides and the back,
   so hidden parts are built from real photos instead of guessed. Download
   `hunyuan3d-dit-v2-mv-turbo_fp16.safetensors` (4.9 GB) from
   `huggingface.co/Comfy-Org/hunyuan3D_2.0_repackaged` (`split_files/`) into the same
   checkpoints folder and **keep its name** (the `-mv` in it is how the gateway recognises it).
   - It needs about 7 GB of memory: on an 8 GB Mac close every other app before building.
   - It also needs 4.9 GB of disk. If your Mac's disk is nearly full, keep models on another
     drive with ComfyUI's `extra_model_paths.yaml` (Desktop: *Settings → Model paths*).
   - The gateway uses `gateway/workflows/hunyuan3d-multiview.api.json`
     (`COMFYUI_MV_WORKFLOW`, `COMFYUI_MV_CHECKPOINT` to override).
   - `pnpm check-setup` shows whether it's ready.

**What the gateway does after the AI** (single photo and 4 photos): welds the mesh, removes
floating bits, fills small holes, simplifies it to a light mesh (about 80,000 triangles on an
8 GB Mac) with smooth normals, then colours it from your photo(s). With one photo the hidden
side gets the front's colours mirrored; with four, every side has its own colours.

## Step 3 — Run the gateway on the Mac

```bash
pnpm gateway          # real Ollama / ComfyUI / Object Capture
# or
pnpm gateway:mock     # fake engines that still produce real GLB files (no GPU needed)
```

You'll see:

```
  🔑 Pairing code: 469 288   (Profile → Your Mac → Pairing code)
  ✅ ThreeD on MacBook-Air
     http://192.168.1.20:8787
     ollama: http://127.0.0.1:11434 (qwen3.5:4b) · comfyui: http://127.0.0.1:8188

  ✅ Ollama 0.x at http://127.0.0.1:11434 — model qwen3.5:4b is ready
```

If the last line is ❌ or ⚠️ instead, it tells you the exact fix (start Ollama,
or `ollama pull qwen3.5:4b`). You don't need to restart the gateway afterwards.
Run `pnpm check-setup` in another terminal at any time to check every link.

| Env var | Default | Meaning |
|---|---|---|
| `THREED_PORT` | 8787 | HTTP/WebSocket port |
| `THREED_DATA_DIR` | `~/ThreeD` | captures, models, paired devices |
| `OLLAMA_URL` / `OLLAMA_MODEL` | `http://127.0.0.1:11434` / `qwen3.5:4b` | assistant |
| `COMFYUI_URL` | `:8188`, then `:8000` | where ComfyUI runs (setting it disables the `:8000` fallback) |
| `COMFYUI_CHECKPOINT` / `COMFYUI_PREFER_MINI` | auto (installed Hunyuan3D, mini on ≤ 16 GB) | force a model / prefer mini |
| `COMFYUI_OCTREE` / `COMFYUI_STEPS` / `COMFYUI_CFG` | from the workflow (256 / 20 / 5) | mesh detail, memory, sampler |
| `COMFYUI_WORKFLOW` | bundled | your own API-format workflow |
| `OBJECT_CAPTURE_BIN` / `OBJECT_CAPTURE_DETAIL` | built CLI / by memory (`medium` on 8 GB, `full` on 16 GB+) | photogrammetry |
| `THREED_TEXTURE_MAX` | by memory (2048 on 8 GB, 4096 on 16 GB+) | longest texture side in the viewer model; Android AR always gets a ≤ 2048 px copy |
| `THREED_MEMORY_GB` | the Mac's RAM | pick the quality tier as if the Mac had this much memory |
| `COMFYUI_MV_WORKFLOW` / `COMFYUI_MV_CHECKPOINT` | bundled / an installed `-mv` model | "4 photos (AI)" |
| `THREED_ADVERTISE` | 1 | Bonjour `_threed._tcp` so phones find the Mac |

Allow incoming connections when macOS asks (Firewall), so phones can reach port 8787.

## Step 4 — Build the shell app

`pnpm start` runs the dev servers: host :8081, profile :9001, gallery :9002, plus
a gateway. Which gateway:

| You run | Gateway | AI answers |
|---|---|---|
| `pnpm start` | mock (started for you) | fake — no Ollama needed |
| `pnpm start --real` | real (started for you) | Ollama / ComfyUI / Object Capture |
| `pnpm gateway` first, then `pnpm start` | the one already running is reused | real |

### iOS
```bash
pnpm pods                          # bundle install + pod install (builds ThreeDMath C++ pod)
pnpm start --real                  # real gateway + host :8081 + profile :9001 + gallery :9002
pnpm ios                           # in another terminal (or open apps/host/ios/ThreeD.xcworkspace)
```
- Info.plist already has camera, local-network and Bonjour (`_threed._tcp`) keys,
  and ATS `NSAllowsLocalNetworking` for plain HTTP to the Mac.
- On first launch iOS asks for **Local Network** access — allow it.

**Real iPhone (from Xcode):**
1. `pnpm pods`, then open **`apps/host/ios/ThreeD.xcworkspace`** (the workspace, not `.xcodeproj`).
2. Start the dev servers so the phone can reach them over Wi-Fi:
   ```bash
   pnpm start --real --device      # listens on this Mac's Wi-Fi address instead of localhost
   ```
3. In Xcode pick the **ThreeD** scheme and your iPhone, set your team under *Signing & Capabilities*
   if needed, and press Run. First time: turn on *Developer Mode* on the phone and trust the
   developer certificate (Settings → General → VPN & Device Management).

`ReferenceError: Property '__PUBLIC_HOST__' doesn't exist` means the phone couldn't reach the dev
server and fell back to the bundle Xcode packed into the app. Use `--device`, keep the phone on the
same Wi-Fi as the Mac, and allow Node in the macOS firewall.

### Android
```bash
pnpm start --real
adb reverse tcp:8081 tcp:8081 && adb reverse tcp:9001 tcp:9001 && adb reverse tcp:9002 tcp:9002 && adb reverse tcp:8787 tcp:8787
pnpm android
```
- In the emulator, pair with `localhost:8787` (emulators can't see Bonjour discovery).
- The app's `jni/CMakeLists.txt` compiles the C++ module; `OnLoad.cpp` registers it.
- A physical phone over USB works with the `adb reverse` line above. Over Wi-Fi only, use
  `pnpm start --device` (dev servers on the Mac's Wi-Fi address).

### Release builds
Without your own key, `assembleRelease` signs with the debug key from this repo. That's fine on your
own phone, but anyone could build an "update" for such an app, so make a key before you share it:

```bash
keytool -genkeypair -v -keystore ~/threed-release.keystore -alias threed -keyalg RSA -keysize 4096 -validity 10000
```

Then add to `~/.gradle/gradle.properties` (not to this repo):

```
THREED_RELEASE_STORE_FILE=/Users/you/threed-release.keystore
THREED_RELEASE_STORE_PASSWORD=…
THREED_RELEASE_KEY_ALIAS=threed
THREED_RELEASE_KEY_PASSWORD=…
```

Back the keystore up: updates must be signed with the same key. A phone with a debug-signed build has
to uninstall it once.

### Firebase Analytics
1. Firebase console → add iOS app `dev.threed.app` and Android app `dev.threed.app`.
2. Put `GoogleService-Info.plist` in `apps/host/ios/ThreeD/` (add it to the Xcode target)
   and `google-services.json` in `apps/host/android/app/`.
3. Rebuild. Without these files the app still runs (Firebase provider is skipped
   with `THREED_FIREBASE=0`; Android only applies the plugin when the file exists).

### Datadog RUM
1. Datadog → *Digital Experience → Add Application → React Native* → copy the
   client token and application ID.
2. Provide them when bundling (they're inlined by Re.Pack's DefinePlugin):
   ```bash
   export THREED_DATADOG_CLIENT_TOKEN=pub_xxx THREED_DATADOG_APPLICATION_ID=xxxx THREED_DATADOG_ENV=dev
   ```
   Without them, Datadog is simply not initialised.

## Step 5 — Pair the phone with the Mac

1. Open **Profile → Your Mac → Find Macs on this Wi-Fi** (or type `192.168.1.20:8787`).
2. Enter the 6-digit code from the gateway terminal → **Pair**.
3. Home shows **Mac connected**. Codes are single-use and rotate every 10 min.

To remove a phone: **Profile → Your Mac → Unpair** on the phone, or on the Mac:

```bash
pnpm devices              # lists paired phones
pnpm devices remove 2     # removes number 2 (lost or sold phone); "all" removes every phone
```

## Step 6 — Capture and build

Home shows the three capture modes as cards. Pick one and tap **Open camera**: the camera opens
full screen, with close / **mode** / grid / auto-capture at the top, and gallery / shutter / last
photo at the bottom. Tap the mode pill to switch mode from a small menu. A **Build 3D** bubble
appears above the shutter once there are enough good photos; tapping it starts the build and
returns to Home, which shows the progress.


- **Photo set (recommended):** 3 rings × 12 shots (eye level, from above, low angle),
  ~30° apart. Each photo is checked natively for blur, exposure, contrast and
  overlap with the previous shot; bad shots are rejected with a tip.
  “Build 3D” unlocks at 20 good photos → Object Capture runs on the Mac.
  The **guide grid** on the camera shows where the next photo goes: a top-down dial of
  the 12 spots around the object, a 3 × 12 grid of every required photo (Above / Eye / Low),
  and one line of what to do (“Step about 30° to your right”). Turn it off with *Guide grid*.
- **From your gallery:** *Choose photos from gallery* adds photos you already took; the
  object is found and the background removed on the phone, like a camera shot.
- **Angle-aware auto-capture:** with *Auto-capture* on, the phone's motion sensors check you've
  moved about 30° (one spot) round the object and hold the phone at the ring's height before it
  shoots, so no two photos come from the same spot. The dial shows where you are (orange) and
  turns green at a good spot. Without motion sensors it falls back to framing only.
- **1 photo (AI):** one clear photo → its cut-out → Hunyuan3D-2 mini in ComfyUI.
- **4 photos (AI):** front, then a quarter turn right three times → four cut-outs →
  Hunyuan3D-2 multi-view (step 2c, item 7). Better shape and colour all round than one photo.
- Tap **Ask local AI** to have Ollama name the object, rate it for the current mode
  (Good / OK / Poor), list what to watch out for and give tips. **Ask again** after more shots.
- When the build finishes, open **Gallery**:
  - **Look at it from every side:** drag in any direction (up and down too, so you can see the
    top and the underside), pinch to zoom, two fingers to move it. Buttons jump to
    Front / Back / Left / Right / Top / Bottom / 3/4 / Reset; picking one or dragging stops
    the auto-rotate. **View in AR** puts it in your room.
  - **Share** it through the phone's share sheet (AirDrop, Messages, WhatsApp, Mail, Files, Drive…):
    the **3D file (.glb)**; on iPhone models, also the **AR file (.usdz)**, which opens in AR from
    Messages or Mail; a **picture** of the current view; or a **view-only link**. The link works in any
    browser on the same Wi-Fi as your Mac for 24 hours and needs no app or pairing. Only a
    random link id is shared, never your device token. **Stop all links** turns them off at once,
    and deleting the model does the same.
  - Sharing files and pictures needs shell 1.1 (new native modules: `react-native-share`,
    `@dr.pogodin/react-native-fs`). Run `pnpm pods` and rebuild.

## Updating from 1.1 to 1.2

1.2 closes a hole that let anyone on your Wi-Fi use the gateway without pairing, so update the Mac first.

```bash
pnpm install
pnpm gateway                  # 1. restart the gateway: this alone closes the hole
pnpm pods && pnpm ios         # 2. rebuild the app (or: pnpm android). It has a new native module (Keychain / Keystore)
pnpm release:miniapp --all    # 3. only if you use OTA: app 1.2 needs Gallery 1.2
```

Phones stay paired. If you ever ran the gateway on a Wi-Fi you share with strangers, also run
`pnpm devices remove all` and pair again.

## Step 7 — Code signing + OTA updates for mini apps

```bash
pnpm keys:codesign            # once: creates code-signing.pem (+ .pub) and embeds
                              # RepackPublicKey into Info.plist / strings.xml
pnpm ios / pnpm android       # rebuild the shell so it carries the public key
pnpm release:miniapp --all    # builds profile + gallery with Re.Pack (production),
                              # signs every chunk, publishes to gateway/ota/
```

Shipping an update to Profile:

```bash
# 1. change apps/profile/src/…, bump apps/profile/package.json "version" (e.g. 1.1.0)
pnpm release:miniapp profile --rollout 20 --notes "New settings"
# 2. widen the rollout later / roll back instantly if needed:
pnpm rollback:miniapp profile 1.1.0 --rollout 100
pnpm rollback:miniapp profile 1.1.0            # disable → phones fall back to 1.0.0
```

Phones fetch `GET /ota/v1/manifest?platform&host&device` at launch (or *Profile →
Check for updates*). A newer version downloaded while the old one is running is
applied on the next launch. If a version fails to load or crashes while
rendering, that phone blacklists it and loads the previous one automatically.

Keep `code-signing.pem` secret (it's git-ignored). Release builds reject any
unsigned or modified bundle.

## Step 8 — Tests

```bash
pnpm test             # Jest: 33 suites / ~480 tests (packages, shell, mini apps, gateway)
pnpm test:native      # C++: 41 tests (SHA-256 vectors, focus/exposure, dHash, overlap, subject cut-outs, real JPEG/PNG files)
pnpm verify:native    # codegen + compiles the Turbo Module against RN headers + C++ tests
pnpm typecheck        # tsc for all 14 workspaces
```

### Detox (end to end, release builds)

```bash
pnpm keys:codesign && pnpm release:miniapp --all   # signed bundles on the gateway
pnpm gateway:mock                                  # terminal 1 (mock engines, pairing helper)
pnpm e2e:build:ios && pnpm e2e:test:ios            # terminal 2
# Android: create an AVD named Pixel_8_API_35, then
pnpm e2e:build:android && pnpm e2e:test:android
```

The E2E build (`THREED_E2E=1`) uses a simulated camera (simulators have none) and
a built-in sample photo, but mini apps are **really** downloaded, signature-checked
and run over the air, and the Profile screen asserts the C++ Turbo Module answers
(`threed-math/1.1.0`).

## Security

Pairing, tokens, share links, upload checks, and the trade-offs of running over plain
HTTP on your home Wi-Fi are explained in [SECURITY.md](SECURITY.md). Run
`pnpm audit` after updating dependencies.

## Troubleshooting

| Symptom | Fix |
|---|---|
| “Cannot reach your Mac” | Same Wi-Fi? macOS firewall allowed Node? Try the IP instead of discovery. |
| iOS: discovery finds nothing | Allow *Local Network* for ThreeD in iOS Settings → Privacy. |
| Mini app shows “Couldn't open profile” | Gateway running? `pnpm release:miniapp --all` done? Keys match the shell build? |
| “gallery” on your Mac is too old for this app | Run the command it shows: `pnpm release:miniapp gallery`. |
| “This phone was removed on your Mac” | Someone ran `pnpm devices remove`. Pair again with the code in the gateway terminal. |
| “⚠️ Too many wrong pairing codes” in the gateway terminal | If it wasn't you, a device on your Wi-Fi is guessing. Paired phones keep working; pairing pauses for the time shown. |
| `NativeThreeDMath is not linked` | `pnpm pods` (iOS) / clean Gradle build (Android); run `pnpm verify:native`. |
| ComfyUI “Value not in list: ckpt_name” | Fixed: the gateway now picks an installed Hunyuan3D model itself. If you see “No Hunyuan3D model…”, download the mini model (step 2c). |
| Upload rejected: “That file is not a JPEG or PNG photo” | The gateway checks the file itself. Use the app's camera or a JPEG/PNG/HEIC photo from the gallery. |
| “ComfyUI isn't running (tried …)” | Open ComfyUI Desktop or run `python main.py`; elsewhere → `COMFYUI_URL`. |
| “…your Mac ran out of memory” / “Lost the connection to ComfyUI” | Close other apps, use the mini model, `COMFYUI_OCTREE=192`, or photo-set mode. |
| “ComfyUI is too old or incomplete” | Update ComfyUI (Desktop: restart and accept the update; git: `git pull`). |
| “the mesh was empty” | Fill the frame with the object on a plain background; the app's guide shows when framing is good. |
| Ollama 404 | `ollama pull qwen3.5:4b` (the gateway error message says which model). |
| “Can't reach Ollama at http://127.0.0.1:11434” | Open the Ollama app or run `ollama serve`, then `pnpm check-setup`. |
| AI tips look the same every time | You're on the mock gateway. Use `pnpm start --real` or `pnpm gateway`. |
| HTTP 409 “Your Mac is building a model” | Expected: the LLM is paused while a 3D job uses the memory. Ask again after it finishes. |
| `EADDRINUSE :8787` | A gateway is already running. `pnpm start` now reuses it; otherwise stop the other one. |
| Object Capture fails “not enough features” | The gateway already retried once at high sensitivity. More photos, textured background, even light, avoid shiny objects. |
| “No Hunyuan3D multi-view model…” | Download the `-mv` model (step 2c, item 7), or use *1 photo (AI)*. |
| Auto-capture never fires | The guide line says why: keep walking round (≈30° per spot) or tilt to the ring's height. Turn auto-capture off to shoot by hand. |
