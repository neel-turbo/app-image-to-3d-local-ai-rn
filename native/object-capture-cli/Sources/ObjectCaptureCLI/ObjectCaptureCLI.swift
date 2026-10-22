// object-capture-cli --input <photos dir> --output <dir> [--detail preview|reduced|medium|full|raw]
//
// Emits one JSON object per line on stdout so the Node gateway can stream
// progress to the phone:
//   {"event":"progress","fraction":0.42,"stage":"Processing"}
//   {"event":"complete","usdz":"/…/model.usdz","obj":"/…/obj/model.obj"}
//   {"event":"error","message":"…"}
import Foundation
import RealityKit

struct Options {
    var input: URL
    var output: URL
    var detail: PhotogrammetrySession.Request.Detail = .medium
    var sampleOrdering: PhotogrammetrySession.Configuration.SampleOrdering = .unordered
    var featureSensitivity: PhotogrammetrySession.Configuration.FeatureSensitivity = .normal
}

func emit(_ object: [String: Any]) {
    if let data = try? JSONSerialization.data(withJSONObject: object),
       let line = String(data: data, encoding: .utf8) {
        print(line)
        fflush(stdout)
    }
}

func fail(_ message: String, code: Int32 = 1) -> Never {
    emit(["event": "error", "message": message])
    exit(code)
}

func parseArguments() -> Options {
    var args = CommandLine.arguments.dropFirst().makeIterator()
    var input: URL?
    var output: URL?
    var detail: PhotogrammetrySession.Request.Detail = .medium
    var ordering: PhotogrammetrySession.Configuration.SampleOrdering = .unordered
    var sensitivity: PhotogrammetrySession.Configuration.FeatureSensitivity = .normal
    while let arg = args.next() {
        switch arg {
        case "--input": input = args.next().map { URL(fileURLWithPath: $0, isDirectory: true) }
        case "--output": output = args.next().map { URL(fileURLWithPath: $0, isDirectory: true) }
        case "--detail":
            switch args.next() ?? "" {
            case "preview": detail = .preview
            case "reduced": detail = .reduced
            case "medium": detail = .medium
            case "full": detail = .full
            case "raw": detail = .raw
            default: fail("Unknown --detail (preview|reduced|medium|full|raw)")
            }
        case "--sequential": ordering = .sequential // photos were taken walking around the object
        case "--high-sensitivity": sensitivity = .high // low-texture objects
        case "--help", "-h":
            print("usage: object-capture-cli --input <dir> --output <dir> [--detail medium] [--sequential] [--high-sensitivity]")
            exit(0)
        default: fail("Unknown argument \(arg)")
        }
    }
    guard let input, let output else { fail("--input and --output are required") }
    return Options(input: input, output: output, detail: detail, sampleOrdering: ordering, featureSensitivity: sensitivity)
}

@main
struct ObjectCaptureCLI {
    static func main() async {
        let options = parseArguments()
        guard PhotogrammetrySession.isSupported else {
            fail("Object Capture is not supported on this Mac (needs Apple Silicon or a GPU with ray tracing).", code: 2)
        }
        let fm = FileManager.default
        try? fm.createDirectory(at: options.output, withIntermediateDirectories: true)
        let objDir = options.output.appendingPathComponent("obj", isDirectory: true)
        try? fm.createDirectory(at: objDir, withIntermediateDirectories: true)
        let usdzURL = options.output.appendingPathComponent("model.usdz")

        var configuration = PhotogrammetrySession.Configuration()
        configuration.sampleOrdering = options.sampleOrdering
        configuration.featureSensitivity = options.featureSensitivity
        // 8 GB Macs: let RealityKit decide memory use; never ask for .raw there.

        let session: PhotogrammetrySession
        do {
            session = try PhotogrammetrySession(input: options.input, configuration: configuration)
        } catch {
            fail("Could not start session: \(error.localizedDescription)")
        }

        // Two outputs from one reconstruction: USDZ (iOS AR Quick Look) and
        // an OBJ folder (converted to GLB by the gateway for model-viewer/Android).
        let requests: [PhotogrammetrySession.Request] = [
            .modelFile(url: usdzURL, detail: options.detail),
            .modelFile(url: objDir, detail: options.detail),
        ]

        let outputs = Task {
            var failed = false
            do {
                for try await output in session.outputs {
                    switch output {
                    case .requestProgress(_, let fraction):
                        emit(["event": "progress", "fraction": fraction, "stage": "Reconstructing"])
                    case .requestProgressInfo(_, let info):
                        if let stage = info.processingStage {
                            emit(["event": "stage", "stage": String(describing: stage)])
                        }
                    case .requestError(_, let error):
                        failed = true
                        emit(["event": "error", "message": error.localizedDescription])
                    case .invalidSample(let id, let reason):
                        emit(["event": "warning", "message": "Sample \(id) ignored: \(reason)"])
                    case .skippedSample(let id):
                        emit(["event": "warning", "message": "Sample \(id) skipped"])
                    case .processingComplete:
                        if !failed {
                            var result: [String: Any] = ["event": "complete", "usdz": usdzURL.path]
                            if let obj = (try? fm.contentsOfDirectory(atPath: objDir.path))?.first(where: { $0.hasSuffix(".obj") }) {
                                result["obj"] = objDir.appendingPathComponent(obj).path
                            }
                            emit(result)
                        }
                        exit(failed ? 1 : 0)
                    case .processingCancelled:
                        fail("Cancelled", code: 130)
                    default:
                        break
                    }
                }
            } catch {
                fail("Session failed: \(error.localizedDescription)")
            }
        }

        do {
            try session.process(requests: requests)
        } catch {
            fail("Could not process: \(error.localizedDescription)")
        }

        signal(SIGTERM) { _ in exit(143) }
        _ = await outputs.result
    }
}
