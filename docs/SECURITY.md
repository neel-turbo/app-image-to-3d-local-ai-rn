# Security

ThreeD runs on your own phone and Mac, over your home Wi-Fi. This page lists how
each part is protected, what a security review (October 2026) found and fixed, and
the trade-offs that remain on purpose.

## How it's protected

| Area | Protection |
|---|---|
| **Pairing** | A 6-digit code from `crypto.randomInt`, single-use, rotates every 10 minutes; checked in constant time; 5 wrong guesses per minute per IP, then HTTP 429. |
| **Device tokens** | 256-bit random tokens; the Mac stores only their SHA-256 hash. Every `/api/v1` and `/viewer` request needs one. |
| **Share links** | 128-bit random link id, stored only as a hash, expires (24 h default, 7 days max), revoked on request or when the model is deleted. Read-only, one model. |
| **Uploads** | JPEG/PNG only — checked by the file's own signature, not just its label; 40 MB cap; one file per request; SHA-256 re-checked; rejected uploads are deleted. |
| **File paths** | Capture, model and share ids are validated before touching the disk, so no request can reach files outside the data folder. |
| **Native tools** | Object Capture, `sips` and ComfyUI are called with argument lists, never through a shell. |
| **Local AI** | Ollama and ComfyUI listen on `127.0.0.1` only; the phone never talks to them. AI answers are validated against a schema and the phone's own measurements. |
| **Viewer page** | Model titles are HTML-escaped; `nosniff` and `X-Frame-Options: DENY` on every response; share pages send `no-referrer`. |
| **OTA updates** | Every mini app chunk is RSA-signed; release builds refuse unsigned or modified code. The private key (`code-signing.pem`) is git-ignored. |
| **Android AR links** | `intent://` links can only open AR viewers (Google app / ARCore), never our own or other apps' screens; fallbacks must be `https`; no URI permission grants. |
| **Gallery WebView** | Stays on the gateway's own pages; no pop-up windows. |
| **iOS networking** | App Transport Security on; only local-network HTTP is allowed. |
| **Secrets in git** | None tracked. `.gitignore` covers signing keys, keystores, `.env` files, Firebase configs and machine-specific files. |

## Fixed in this review

| Finding | Risk | Fix |
|---|---|---|
| Uploads were trusted by their declared type only | A paired device could store any file as `.jpg` and have it handed to image tools | File signature must be JPEG/PNG (`isJpegOrPng`) |
| Rejected uploads left temp files | Disk could fill up | Temp file deleted on every failure path |
| Photo `index` not validated | Odd values could confuse ordering | Whole number 0–999 only |
| No hardening headers | MIME sniffing / framing of gateway pages | `nosniff` + `X-Frame-Options: DENY` |
| Android intent fallback accepted any URL scheme | A page in the WebView could open `file:`/`content:` or other apps | AR packages only; `https` fallbacks only |
| Gallery WebView could navigate anywhere | Phishing page inside the app | Same-origin navigation only |
| Vulnerable build-time packages (`undici`, `adm-zip`, `@grpc/grpc-js`) | Only in build tools / unused Firebase web SDK | Pinned fixed versions with pnpm `overrides` |

`pnpm audit --prod` now reports 2 issues, both accepted below.

## Accepted on purpose

| Item | Why it's accepted | How to harden |
|---|---|---|
| **Plain HTTP on your LAN** | There is no public certificate for a `192.168.x.x` address. Anyone on the same Wi-Fi could see photos and the device token in transit. | Use a trusted home network, or put the gateway behind HTTPS (Tailscale, Caddy) and set `cleartextTrafficPermitted="false"` on Android. |
| **Token in the viewer URL** (`?token=`) | The Gallery WebView and WebSocket can't send headers. URLs stay on your devices; the gateway doesn't log them. | Same as above (HTTPS). |
| **Token stored in AsyncStorage** | App-private storage, not readable by other apps on a normal phone. | Move to Keychain / Keystore (e.g. a secure-storage module) for rooted/jailbroken devices. |
| **A paired phone can use all of the gateway** | Pairing is the trust boundary: only phones you paired. | Unpair by deleting `~/ThreeD/devices.json` entries. |
| **`braces` (Metro) and `uuid` 7 (bootsplash generator)** | Build tools only, never in the app or gateway; `braces` has no fixed release; the `uuid` advisory covers v3/v5/v6, the tool uses v4. | Recheck with `pnpm audit --prod` after updates. |
| **`pnpm start --device`** | Dev servers become reachable on your Wi-Fi (they serve app source code). | Development only; use plain `pnpm start` when not testing on a phone. |
| **Error messages to paired phones may include local paths** | Helps you fix setup problems; only paired devices see them. | — |

## Checking it yourself

```bash
pnpm audit --prod          # known-vulnerable dependencies
pnpm test                  # includes upload, auth, share-link and WebView checks
git ls-files | grep -iE "\.pem|keystore|\.env"   # only the public debug.keystore should show
```
