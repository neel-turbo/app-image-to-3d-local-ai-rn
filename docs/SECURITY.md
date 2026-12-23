# Security

ThreeD runs on your own phone and Mac, over your home Wi-Fi. This page lists how
each part is protected, what the security reviews found and fixed, and the
trade-offs that remain on purpose.

> **Using a version from before 1.2?** Update the Mac gateway first. Until then, anyone
> on the same Wi-Fi can use it without pairing (first row of the table below).

## How it's protected

| Area | Protection |
|---|---|
| **Gateway access** | Every route needs a paired phone unless it is on a short public list (`PUBLIC_ROUTES` in `gateway/src/app.ts`). The check looks at the route the server matched, not at the text of the address. A test fails if the list changes. |
| **Pairing** | A 6-digit code from `crypto.randomInt`, single-use, rotates every 10 minutes, checked in constant time. 5 wrong guesses per minute per address. After 10 wrong guesses from the whole network the code is replaced and pairing pauses (30 s, then longer each time, up to 15 min). Web pages can't send pairing requests. |
| **Device tokens** | 256-bit random tokens. The Mac stores only their SHA-256 hash; the phone keeps its token in the iOS Keychain / Android Keystore. Sent in a header, never in an address. |
| **Removing a phone** | **Unpair** in the app, or `pnpm devices remove <number>` on the Mac. Takes effect within a second; an open connection gets no further updates. |
| **3D page and AR viewers** | They get a ticket for one model's files: read-only, 1–2 hours, cancelled when the gateway restarts. The page's Content-Security-Policy allows its own script and files, and no other site. |
| **Share links** | 128-bit random link id, stored only as a hash, expires (24 h default, 7 days max), revoked on request or when the model is deleted. Read-only, one model. |
| **Uploads** | JPEG/PNG only, checked by the file's own signature; 40 MB per photo, 200 photos per capture, 10 builds waiting; SHA-256 re-checked; rejected uploads are deleted. |
| **Files on the Mac** | `~/ThreeD` is readable by your user only. Capture, model and share ids are validated before touching the disk. |
| **Native tools** | Object Capture, `sips` and ComfyUI are called with argument lists, never through a shell. |
| **Local AI** | Ollama and ComfyUI listen on `127.0.0.1` only; the phone never talks to them. AI answers are validated against a schema and the phone's own measurements. |
| **OTA updates** | In release builds, code that isn't part of the installed app only runs with your RSA signature, wherever it was loaded from. The app builds the download address itself and refuses mini app versions older than `MINI_APP_MIN_VERSIONS`. |
| **Android AR links** | `intent://` links can only open Google's Scene Viewer, and the fallback only `https://arvr.google.com`. |
| **Gallery WebView** | Stays on the gateway's own pages; no pop-up windows. |
| **Photos (C++)** | Pictures over 120 megapixels are refused before memory is allocated; damaged EXIF data can't cause reads outside the file. The tests also pass with AddressSanitizer and UBSan. |
| **Backups** | Android copies no app data to the cloud or to a new phone; the iOS token stays on the device. Pair again on a new phone. |
| **Analytics** | Optional. Datadog sends nothing until your saved choice is loaded. |
| **Secrets in git** | None tracked. `.gitignore` covers signing keys, keystores, `.env` files, Firebase configs and machine-specific files. |

## Fixed in 1.2 (December 2026)

| Finding | Risk | Fix |
|---|---|---|
| **Pairing check could be skipped** by writing the address differently (`/%61pi/v1/models`, or a full `http://…` address) | **Critical.** Anyone on the same Wi-Fi could see, add and delete photos and models without pairing | Locked by default, by matched route |
| **Mini app code from other addresses ran unchecked** | **High.** A fake gateway on the network could run its own code in the app | Every script not in the app must be signed |
| Known vulnerabilities in 62 dependency reports (2 critical, 28 high) | Mostly build tools; `ws`, `fastify` and `@fastify/static` run in the gateway | Updated, or pinned to fixed versions with range-limited pnpm `overrides` |
| Token in viewer, image, AR and WebSocket addresses | Reached the Google app and Safari, and their histories | Headers and tickets |
| "Unpair" only forgot the token on the phone | A copied token kept working forever | `DELETE /api/v1/pair`, `pnpm devices` |
| One pairing code could pair several phones when sent at the same moment | A second device could slip in | Code is used up before anything else happens |
| Pairing guesses limited per address only | Many addresses could try many codes | Limit for the whole network |
| Old signed mini apps could be served again | Brings back fixed problems | Minimum versions in the shell |
| Photos uploaded at the same time to one capture overwrote each other's record | Lost photos | Uploads to a capture take turns |
| Token in plain app storage, data folder readable by other users of the Mac | Local exposure | Keychain / Keystore, private permissions |
| Android release builds always signed with the public debug key | Anyone could build an "update" | Your own key, with a warning when it's missing |
| EXIF offset overflow on 32-bit Android phones; no limit on decoded picture size | Crash from a damaged photo | Bounds and size checks |
| Internal error details sent to phones; no limits on sockets, builds or slow requests; opted-out users tracked for a moment at launch; empty iOS location permission | Low | Fixed |

## Fixed in 1.1 (October 2026)

| Finding | Fix |
|---|---|
| Uploads were trusted by their declared type only | File signature must be JPEG/PNG (`isJpegOrPng`) |
| Rejected uploads left temp files; photo `index` not validated | Deleted on every failure; whole number 0–999 only |
| No hardening headers | `nosniff`, `X-Frame-Options: DENY` |
| Android intent fallback accepted any URL scheme; Gallery WebView could navigate anywhere | AR viewers only; same-origin navigation only |

## Accepted on purpose

| Item | Why it's accepted | How to harden |
|---|---|---|
| **Plain HTTP on your LAN** | There is no public certificate for a `192.168.x.x` address. Someone already on your Wi-Fi with the right tools could watch the traffic, photos and token included, or pretend to be the Mac while you pair. | Use a trusted home network, not a café or office one. Or put the gateway behind HTTPS (Tailscale, Caddy) and set `cleartextTrafficPermitted="false"` on Android. |
| **A paired phone can use all of the gateway** | Pairing is the trust boundary: only phones you paired. | `pnpm devices` shows them. |
| **`?token=` still accepted on three read-only routes** | App builds before 1.2 need it for the viewer, files and live updates. | Remove `QUERY_TOKEN_ROUTES` in `gateway/src/app.ts` once every phone runs 1.2. |
| **Token falls back to app storage** if the phone's Keychain / Keystore refuses to save | Otherwise the phone would have to pair again at every launch. | — |
| **`stream-json` 1.x** (3 moderate advisories: GHSA-528h-pc64-c93x, GHSA-hqr4-qq8f-hg3x, GHSA-mjw6-4jj6-33hc) | Only Detox uses it, to read its own log files during tests. Never in the app or gateway. The fixed 3.x can't be loaded by Detox. They are the only entries in `auditConfig.ignoreGhsas`. | Remove the entries when Detox updates. |
| **`pnpm start --device`** | Dev servers become reachable on your Wi-Fi (they serve app source code). | Development only; use plain `pnpm start` when not testing on a phone. |
| **Build errors shown on the phone may include local paths** | Helps you fix setup problems; only paired phones see them. | — |

## Checking it yourself

```bash
pnpm audit                 # known-vulnerable dependencies: only the 3 ignored ones above
pnpm test                  # gateway/test/security.test.ts replays the attacks above
pnpm devices               # phones that can use this Mac
git ls-files | grep -iE "\.pem|keystore|\.env"   # only the public debug.keystore should show
```
