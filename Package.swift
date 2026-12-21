// swift-tools-version: 5.9
import PackageDescription
let package = Package(name: "TinkerGlassScreenCast", platforms: [.macOS(.v14)], targets: [
    .target(name: "CastCore"),
    .executableTarget(name: "ScreenCast", dependencies: ["CastCore"]),
    .testTarget(name: "CastCoreTests", dependencies: ["CastCore"], resources: [.copy("Fixtures")])
])
