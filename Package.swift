// swift-tools-version: 5.10
import PackageDescription

let package = Package(
    name: "Luma",
    platforms: [.macOS(.v14)],
    dependencies: [.package(url: "https://github.com/sparkle-project/Sparkle", exact: "2.11.0")],
    targets: [
        .executableTarget(
            name: "Luma",
            dependencies: [.product(name: "Sparkle", package: "Sparkle")],
            path: "Sources/Luma",
            // Where scripts/build-app.sh puts Sparkle.framework.
            linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@executable_path/../Frameworks"])]
        ),
    ]
)
