// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "OvertureCore",
    platforms: [
        .iOS(.v18),
        .macOS(.v15),
    ],
    products: [
        .library(
            name: "OvertureCore",
            targets: ["OvertureCore"]
        ),
    ],
    targets: [
        .target(
            name: "OvertureCore"
        ),
        .testTarget(
            name: "OvertureCoreTests",
            dependencies: ["OvertureCore"]
        ),
    ]
)
