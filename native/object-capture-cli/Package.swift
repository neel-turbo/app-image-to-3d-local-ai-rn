// swift-tools-version:5.9
// macOS-only CLI around RealityKit's PhotogrammetrySession (Apple Object Capture).
// Runs entirely on-device on any Apple Silicon Mac (M1 8 GB included).
import PackageDescription

let package = Package(
    name: "ObjectCaptureCLI",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "ObjectCaptureCLI",
            path: "Sources/ObjectCaptureCLI"
        )
    ]
)
