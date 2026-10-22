# object-capture-cli

Tiny Swift wrapper around Apple's `PhotogrammetrySession` (RealityKit Object
Capture). Runs fully on-device on any Apple Silicon Mac, including an 8 GB M1.

```bash
cd native/object-capture-cli
swift build -c release
# binary: .build/release/ObjectCaptureCLI
.build/release/ObjectCaptureCLI --input ~/photos/mug --output /tmp/mug --detail medium
```

It prints JSON lines (`progress`, `stage`, `warning`, `complete`, `error`) that
the gateway streams to the phone. Output: `model.usdz` + `obj/*.obj` (the
gateway converts OBJ → GLB for the in-app viewer and Android AR).

On 8 GB machines prefer `--detail reduced` or `medium`, and close other apps.
