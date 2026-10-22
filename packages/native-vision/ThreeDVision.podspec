require "json"

package = JSON.parse(File.read(File.join(__dir__, "package.json")))

# Nitro module (Swift). Autolinked through apps/host's dependency on
# @threed/native-vision. Generated bindings come from `pnpm --filter
# @threed/native-vision specs` (nitrogen) and are committed in nitrogen/generated.
Pod::Spec.new do |s|
  s.name         = "ThreeDVision"
  s.version      = package["version"]
  s.summary      = package["description"]
  s.homepage     = "https://github.com/your-org/threed-superapp"
  s.license      = "MIT"
  s.authors      = "ThreeD"

  s.platforms    = min_supported_versions
  s.source       = { :path => "." }

  s.source_files = [
    "ios/**/*.{swift}",
    "ios/**/*.{m,mm}",
  ]
  s.frameworks = ["Vision", "CoreVideo", "CoreGraphics", "ImageIO", "CoreMotion"]

  load 'nitrogen/generated/ios/ThreeDVision+autolinking.rb'
  add_nitrogen_files(s)

  s.dependency 'VisionCamera'
  s.dependency 'React-jsi'
  s.dependency 'React-callinvoker'
  install_modules_dependencies(s)
end
