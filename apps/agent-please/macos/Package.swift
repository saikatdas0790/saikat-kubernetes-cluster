// swift-tools-version: 6.4

import PackageDescription

let package = Package(
    name: "AgentPleaseMacFeature",
    platforms: [.macOS("26.6")],
    products: [
        .library(name: "AgentPleaseMacFeature", targets: ["AgentPleaseMacFeature"]),
    ],
    dependencies: [
        .package(path: "../apple-transport"),
        .package(url: "https://github.com/apple/swift-openapi-generator", from: "1.14.4"),
        .package(url: "https://github.com/apple/swift-openapi-runtime", from: "1.13.4"),
        .package(url: "https://github.com/apple/swift-openapi-urlsession", from: "1.4.0"),
        .package(url: "https://github.com/modelcontextprotocol/swift-sdk.git", from: "0.12.1"),
    ],
    targets: [
        .target(
            name: "AgentPleaseMacFeature",
            dependencies: [
                .product(name: "MCP", package: "swift-sdk"),
                .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
                .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession"),
                .product(name: "WebRTCTransport", package: "apple-transport"),
            ],
            exclude: [
                "App/Tests",
                "Routes/Agent/Tests",
                "Routes/Auth/Tests",
            ],
            swiftSettings: [
                .enableUpcomingFeature("ApproachableConcurrency"),
            ],
            plugins: [
                .plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator"),
            ]
        ),
        .testTarget(
            name: "AgentPleaseMacFeatureAgentTests",
            dependencies: [
                "AgentPleaseMacFeature",
                .product(name: "WebRTCTransport", package: "apple-transport"),
            ],
            path: "Sources/AgentPleaseMacFeature/Routes/Agent/Tests"
        ),
        .testTarget(
            name: "AgentPleaseMacFeatureAuthTests",
            dependencies: ["AgentPleaseMacFeature"],
            path: "Sources/AgentPleaseMacFeature/Routes/Auth/Tests"
        ),
        .testTarget(
            name: "AgentPleaseMacFeatureAppTests",
            dependencies: ["AgentPleaseMacFeature"],
            path: "Sources/AgentPleaseMacFeature/App/Tests"
        ),
    ]
)