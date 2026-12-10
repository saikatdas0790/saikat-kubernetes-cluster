// swift-tools-version: 6.4

import PackageDescription

let package = Package(
    name: "AgentPleaseTransport",
    platforms: [.iOS("26.6"), .macOS("26.6"), .visionOS("26.6")],
    products: [
        .library(
            name: "WebRTCTransport",
            targets: ["WebRTCTransport"]
        ),
    ],
    dependencies: [
        .package(url: "https://github.com/stasel/WebRTC", from: "158.0.0"),
    ],
    targets: [
        .target(
            name: "WebRTCTransport",
            dependencies: [
                .product(name: "WebRTC", package: "WebRTC"),
            ],
            swiftSettings: [
                .enableUpcomingFeature("ApproachableConcurrency"),
            ]
        ),
        .testTarget(
            name: "WebRTCTransportTests",
            dependencies: ["WebRTCTransport"],
            path: "Tests/WebRTCTransportTests"
        ),
    ]
)