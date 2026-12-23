# ThreeD — turn photos into 3D models

Take photos of an object with your phone, and your Mac turns them into a 3D model
you can spin around, view in AR in your room, and share. **Everything runs on
your own phone and Mac; no cloud.**

## How it works

```
 📱 Phone app                          💻 Your Mac (same Wi-Fi)
 ─────────────                         ────────────────────────
 1. Take or choose ── upload ───────▶  2. ThreeD gateway (small server)
    photos (app checks                     ├─ Apple Object Capture  (photo set → 3D)
    each one and cuts                      ├─ ComfyUI + Hunyuan3D   (1 or 4 photos → 3D, AI)
    out the object)                        └─ Ollama                (AI capture tips)
                                                    │
 4. View, AR, share ◀──── 3D model ─────  3. Builds the model
```

There are three ways to make a model:

| Mode | You take | Result | Best for |
|---|---|---|---|
| **Photo set** (recommended) | 3 rings × 12 photos around the object | Accurate shape with real colours all round | Real objects you want to keep |
| **4 photos** (AI) | Front, back and both sides | AI shape built from all four sides, coloured all round | Quick and good, if your Mac has the multi-view model |
| **Single photo** (AI) | 1 photo | AI-guessed shape, coloured from your photo | Quick tries |

## Screenshots

**Home — pick how to capture**
<table>
<tr>
<td align="center" width="33%"><img src="project-ss/small/home-screen.jpg" width="220" alt="Home: open the camera or pick photos, Mac connected"><br><sub>Home: open the camera or pick photos, Mac connected</sub></td>
<td align="center" width="33%"><img src="project-ss/small/home-screen-photo-set.jpg" width="220" alt="Photo set: 3 rings × 12 photos, ring-by-ring guide"><br><sub>Photo set: 3 rings × 12 photos, ring-by-ring guide</sub></td>
<td align="center" width="33%"><img src="project-ss/small/home-screen-4-photo.jpg" width="220" alt="4 photos (AI): front, sides and back"><br><sub>4 photos (AI): front, sides and back</sub></td>
</tr>
<tr>
<td align="center" width="33%"><img src="project-ss/small/home-screen-1-photo.jpg" width="220" alt="1 photo (AI): one clear photo, AI guesses the rest"><br><sub>1 photo (AI): one clear photo, AI guesses the rest</sub></td>
</tr>
</table>

**Gallery mini app — your 3D models**
<table>
<tr>
<td align="center" width="33%"><img src="project-ss/small/mini-app-gallery.jpg" width="220" alt="Gallery: every model built on your Mac"><br><sub>Gallery: every model built on your Mac</sub></td>
<td align="center" width="33%"><img src="project-ss/small/mini-app-gallery-model-detail-1.jpg" width="220" alt="3D viewer: drag to orbit, jump to any view"><br><sub>3D viewer: drag to orbit, jump to any view</sub></td>
<td align="center" width="33%"><img src="project-ss/small/mini-app-gallery-model-detail-2.jpg" width="220" alt="Model details with View in AR and Share"><br><sub>Model details with View in AR and Share</sub></td>
</tr>
<tr>
<td align="center" width="33%"><img src="project-ss/small/mini-app-gallery-model-detail-share-options.jpg" width="220" alt="Share: 3D file, AR file, picture or view-only link"><br><sub>Share: 3D file, AR file, picture or view-only link</sub></td>
</tr>
</table>

**View in AR — the model in your room**
<table>
<tr>
<td align="center" width="33%"><img src="project-ss/small/ar-img-1.jpg" width="220" alt="AR: the scanned mouse placed on the rug"><br><sub>AR: the scanned mouse placed on the rug</sub></td>
<td align="center" width="33%"><img src="project-ss/small/ar-img-2.jpg" width="220" alt="AR: walk around it like a real object"><br><sub>AR: walk around it like a real object</sub></td>
<td align="center" width="33%"><img src="project-ss/small/ar-img-3.jpg" width="220" alt="AR: Scene Viewer controls on Android"><br><sub>AR: Scene Viewer controls on Android</sub></td>
</tr>
</table>

**Profile mini app — you, your Mac, updates**
<table>
<tr>
<td align="center" width="33%"><img src="project-ss/small/mini-app-profile-1.jpg" width="220" alt="Profile: your name and the paired Mac"><br><sub>Profile: your name and the paired Mac</sub></td>
<td align="center" width="33%"><img src="project-ss/small/mini-app-profile-2.jpg" width="220" alt="Mini app updates, analytics consent, versions"><br><sub>Mini app updates, analytics consent, versions</sub></td>
</tr>
</table>

**On the Mac**

<img src="project-ss/small/gateway.jpg" width="700" alt="ThreeD gateway running">
<br><sub>The gateway: pairing code, Wi-Fi address, and Ollama ready</sub>

<img src="project-ss/small/comfyui.jpg" width="700" alt="ComfyUI starting">
<br><sub>ComfyUI running on the Mac's GPU (MPS) for the AI modes</sub>

## Using the app

- **Home** shows the three ways to capture as cards: pick one, then tap **Open camera**
  (or the gallery button to use photos you already have). Your progress, the cut-out
  of the last photo, the AI's tips and the build progress all show here.
- **The camera** opens full screen. Everything floats over the preview:
  - top: close, the **mode** pill (tap it to switch mode), the **guide grid** and
    **auto-capture** toggles, and what to do for this photo;
  - bottom: choose from gallery, the shutter (its ring turns green when the shot is
    good), and your last photo with a count like `12/36`;
  - a **Build 3D** bubble pops up above the shutter as soon as you have enough photos.
- **Gallery** and **Profile** are the other two tabs.

## Features

**Capturing photos**
- **Guide grid on the camera:** shows where to take the next photo. A top-down dial
  marks the 12 spots around the object, a 3 × 12 grid shows every required photo
  (Above / Eye level / Low), and one line tells you what to do ("Step about 30° to
  your right"). Rule-of-thirds lines help keep the object centred. Can be turned off.
- **Live framing help:** a box follows the object and tells you to move closer,
  back, left or right.
- **Angle-aware auto-capture:** using the phone's motion sensors, it waits until
  you've walked to a new spot (about 30° round the object) at the right height,
  then takes the photo when you hold steady. The guide's dial shows where you are.
- **Instant photo checks:** each photo is checked on the phone for blur, light,
  contrast and overlap. Overlap uses the angle you moved, how much the picture changed
  and where the object is in it, so turning on the spot doesn't count as walking round.
  Bad shots are rejected with a tip.
- **Choose from gallery:** use photos you already took instead of the camera.
- **Automatic background removal:** the object is found and cut out on the phone
  (Apple Vision on iPhone, ML Kit on Android), for camera and gallery photos alike.
- **Ask local AI:** an AI model on your Mac names the object, rates the photo
  for 3D and gives tips.

**Your 3D models**
- **Gallery with 3D viewer:** spin, zoom, and jump to front / back / top views.
- **View in AR:** place the model in your room (AR Quick Look on iPhone, Scene
  Viewer on Android).
- **Share:** send the 3D file, the AR file (iPhone), a picture, or a 24-hour
  view-only link through the phone's share sheet.
- **Cleaner AI models:** floating bits removed, small holes filled, smooth
  surfaces, and a lighter mesh that loads fast; then coloured from your photos.
- **Best quality for your Mac:** more memory buys finer detail automatically
  (full-detail photo sets and 4K textures on 16 GB+ Macs). Android AR gets a
  lighter copy so colours always show.
- **Studio lighting in the viewer:** soft, even light that keeps colours true.
- **Clean, modern look:** vector icons, a brand gradient and light/dark themes,
  shared by the main app and both mini apps.

**Behind the scenes**
- **Private by design:** nothing leaves your Wi-Fi; phones must pair with a
  6-digit code, and you can remove a phone at any time (`pnpm devices`).
- **Over-the-air updates:** the Gallery and Profile mini apps update without an
  App Store release, with staged rollouts and automatic rollback if a version
  crashes.
- **Camera that recovers:** the camera stops when the app goes to the
  background and restarts by itself, instead of crashing.

## What to expect (measured on an M1 MacBook Air, 8 GB)

| Mode | Build time | Quality | Tips |
|---|---|---|---|
| **Photo set** (Object Capture) | 1–2 min (24–37 photos) | Best: true shape and real colours, small details like logos and buttons. The underside stays open unless you photograph it too. | Use solid, matte objects. Thin, shiny or dark things (a laptop, a phone screen) come out broken. |
| **4 photos** (AI, multi-view) | about 35 min | Good all round: hair, back and sides follow your real photos. | Close other apps first: it needs ~7 GB. On 16 GB+ Macs it is much faster. |
| **1 photo** (AI) | about 6 min | Good from the front and sides. The back is a guess: front details (like a face) are mirrored onto it. | Use a clear three-quarter view on a plain background. |

All AI models are cleaned up before you see them (floating bits removed, holes filled,
about 80,000 smooth triangles) and coloured from your photos. The viewer uses soft studio
lighting, so colours look like the real object.

## Everything in this project, one line each

**Phone app (shell)**
- **Splash** — starts the app, restores your settings and checks for mini app updates.
- **Home** — pick a capture mode, open the camera or the gallery, and follow your capture and build.
- **Full-screen camera** — live preview with floating controls, mode menu, guide grid and a Build bubble.
- **Tabs** — Home, Gallery and Profile, with vector icons.
- **Theme** — one design system (colours, gradients, icons) shared by every screen, light and dark.

**Capturing**
- **Three modes** — photo set (36 photos), 4 photos (AI) or 1 photo (AI).
- **Guide grid** — shows where to stand for the next photo (dial + 3 × 12 grid + one-line tip).
- **Angle-aware auto-capture** — motion sensors wait for a new spot and the right height, then shoot.
- **Live framing** — a box follows the object and says move closer, back, left or right.
- **Photo checks** — blur, light, contrast and overlap are measured in C++ on the phone.
- **Background removal** — Apple Vision / ML Kit find the object and cut it out on the phone.
- **Choose from gallery** — use photos you already took, with the same checks and cut-outs.
- **Ask local AI** — Ollama on your Mac names the object, rates the photo and gives tips.

**Building on the Mac (gateway)**
- **Pairing** — a 6-digit code links your phone to your Mac.
- **Uploads** — photos go to the Mac one by one, checked and de-duplicated.
- **Job queue** — one heavy job at a time, freeing memory between them.
- **Photo set → Apple Object Capture** — accurate, textured model in 1–2 minutes.
- **4 photos → Hunyuan3D multi-view** — AI shape built from every side (ComfyUI).
- **1 photo → Hunyuan3D mini** — AI shape from a single photo (ComfyUI).
- **Mesh clean-up** — floating bits removed, holes filled, simplified, smooth normals.
- **Colouring** — AI models coloured from your photos, only where the camera saw.
- **Quality by memory** — more detail automatically on Macs with more memory.
- **AR copy** — a lighter model so Android AR always shows colours.
- **Repair script** — `fix-ar-textures` updates models made before an improvement.
- **Setup check** — `pnpm check-setup` tests every link and says how to fix it.

**Your 3D models**
- **Gallery** — every model, with a 3D viewer and front / back / top views.
- **Viewer** — `<model-viewer>` served by your Mac, soft studio lighting, works offline.
- **AR** — AR Quick Look on iPhone, Scene Viewer on Android.
- **Share** — the 3D file, the iPhone AR file, a picture, or a 24-hour view-only link.

**Updates, tracking, safety**
- **Over-the-air mini apps** — Profile and Gallery update without the App Store, signed, with staged rollouts and auto-rollback.
- **Analytics** — anonymous events to Firebase Analytics and Datadog, with a consent switch.
- **Camera recovery** — the camera stops in the background and restarts cleanly.
- **Security** — hashed tokens, Keychain / Keystore on the phone, signed updates, checked uploads, locked-down WebView and AR links ([details](docs/SECURITY.md)).

**For developers**
- **Monorepo** — pnpm workspaces with one pinned version of every dependency.
- **Native code** — C++ photo maths, Swift and Kotlin vision + motion modules.
- **Tests** — ~480 Jest tests, 41 C++ tests and Detox end-to-end tests.
- **Docs** — setup, architecture, technologies and security guides in `docs/`.

## What's inside

The phone app is a **super app**: one main app (the *shell*) that downloads two
smaller *mini apps* over the air, so they can be updated without an App Store release.

| Folder | What it is |
|---|---|
| `apps/host` | The main phone app: splash, camera/capture screen, tabs. |
| `apps/gallery` | Mini app: your 3D models, viewer, AR, sharing. |
| `apps/profile` | Mini app: your name, pairing with the Mac, updates, privacy. |
| `packages/` | Shared code: theme and UI, Redux store, analytics, OTA updates, Mac connection, and two native modules (C++ photo maths, on-device object detection). |
| `gateway/` | The server that runs on your Mac. |
| `native/object-capture-cli/` | Small Swift tool that runs Apple Object Capture. |
| `scripts/` | Dev runner, mini app release/rollback, signing keys. |
| `docs/` | Detailed guides (see below). |

**Main technologies:** React Native 0.87, TypeScript, Re.Pack + Module Federation
(mini apps), Redux Toolkit, VisionCamera, C++, Swift, Kotlin, Node.js + Fastify,
Ollama, ComfyUI, Apple Object Capture, Firebase Analytics and Datadog.
The full list with versions is in **[docs/TECHNOLOGIES.md](docs/TECHNOLOGIES.md)**.

## What you need

- An **Apple Silicon Mac** (an M1 with 8 GB is enough) running macOS 14 or newer
- An **iPhone or Android phone** on the same Wi-Fi as the Mac
- **Node.js** 22.13+ and **pnpm** 10+
- **Xcode** 16+ (iOS) and/or **Android Studio** (Android)
- **Ollama** for AI tips; **ComfyUI** only for the two AI modes (1 photo / 4 photos)

## Quick start

```bash
# 1. Install
pnpm install

# 2. Get the AI model for capture tips (keep the Ollama app running)
ollama pull qwen3.5:4b

# 3. Check that everything is set up (it tells you how to fix anything missing)
pnpm check-setup

# 4. Start the Mac gateway and the app's dev servers
pnpm start --real

# 5. In a second terminal, run the app
pnpm pods && pnpm ios      # iPhone simulator
pnpm android               # Android (USB)
```

**On a real iPhone**, start the dev servers with `--device` so the phone can reach
them over Wi-Fi, then run from Xcode (open `apps/host/ios/ThreeD.xcworkspace`):

```bash
pnpm start --real --device
```

Then on the phone: **Profile → Your Mac → Find Macs on this Wi-Fi**, and type in
the 6-digit pairing code shown in the gateway terminal. You're ready to capture.

> No AI installed yet? `pnpm start` (without `--real`) uses a fake gateway that
> still produces real 3D files, so you can try the whole app first.

Step-by-step instructions for each part (Object Capture, ComfyUI, Firebase,
Datadog, OTA releases, Detox) are in **[docs/SETUP.md](docs/SETUP.md)**.

## Everyday commands

| Command | What it does |
|---|---|
| `pnpm start` | Starts a **fake** gateway + the app's dev servers. No AI needed. |
| `pnpm start --real` | Same, with the **real** gateway (Ollama, ComfyUI, Object Capture). |
| `pnpm start --real --device` | Same, reachable from a real phone over Wi-Fi (iPhone from Xcode). |
| `pnpm gateway` | Only the Mac gateway (real AI). |
| `pnpm check-setup` | Checks Node, Ollama, ComfyUI (both AI models), Object Capture, gateway, Wi-Fi address, and the quality settings for your Mac. |
| `pnpm --filter @threed/gateway fix-ar-textures` | Repairs models made before an update: colours grey AI models and shrinks textures for Android AR. |
| `pnpm ios` / `pnpm android` | Builds and runs the phone app. |
| `pnpm test` | Runs all JavaScript/TypeScript tests (Jest). |
| `pnpm test:native` | Runs the C++ tests. |
| `pnpm devices` | Lists the phones paired with this Mac; `pnpm devices remove <number>` removes one. |
| `pnpm audit` | Checks dependencies for known security issues (see docs/SECURITY.md). |
| `pnpm typecheck` | Type-checks every package. |
| `pnpm release:miniapp <profile\|gallery\|--all>` | Builds, signs and publishes a mini app update. |
| `pnpm rollback:miniapp <app> <version>` | Turns off a bad mini app update. |

All commands are explained in [docs/SETUP.md](docs/SETUP.md).

## Documentation

| Document | Read it to |
|---|---|
| [docs/SETUP.md](docs/SETUP.md) | Set everything up step by step, and fix common problems. |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Understand how the parts fit together and why. |
| [docs/TECHNOLOGIES.md](docs/TECHNOLOGIES.md) | See every technology used, with versions and what it's for. |
| [docs/SECURITY.md](docs/SECURITY.md) | See how the app and your Mac are protected, and the known trade-offs. |

## Common problems

| Problem | Fix |
|---|---|
| Phone says "Cannot reach your Mac" | Same Wi-Fi? Allow Node in the macOS firewall. Try typing the Mac's IP. |
| Single-photo model is plain grey | Restart the gateway, then run `pnpm --filter @threed/gateway fix-ar-textures` to colour old models. |
| iPhone: `ReferenceError: … '__PUBLIC_HOST__'` | The phone can't reach the dev servers. Start them with `pnpm start --real --device` (same Wi-Fi as the Mac). |
| Android: **View in AR** shows a black screen and returns to the app | Google's AR viewer (inside the Google app) is crashing — it fails with Google's own sample models too. Update the Google app in the Play Store; if that doesn't help, Settings → Apps → Google → Clear cache, or ⋮ → Uninstall updates. The in-app 3D view and sharing still work. |
| "Camera paused" on Android | Another app or the lock screen took the camera. Close other camera apps and tap **Try again**. |
| AI tips are always the same | You're on the fake gateway. Use `pnpm start --real`. |

More fixes: [docs/SETUP.md → Troubleshooting](docs/SETUP.md#troubleshooting).

## License

[MIT](LICENSE) © 2026 neel-turbo
