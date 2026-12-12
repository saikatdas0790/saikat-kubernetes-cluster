// swift-tools-version: 6.4

import PackageDescription

let package = Package(
    name: "AgentPleaseFeature",
    platforms: [.iOS("26.6"), .macOS("26.6"), .visionOS("26.6")],
    products: [
        .library(name: "AgentPleaseFeature", targets: ["AgentPleaseFeature"]),
    ],
    dependencies: [
        .package(path: "../apple-transport"),
        .package(url: "https://github.com/apple/swift-openapi-generator", from: "1.14.4"),
        .package(url: "https://github.com/apple/swift-openapi-runtime", from: "1.13.4"),
        .package(url: "https://github.com/apple/swift-openapi-urlsession", from: "1.4.0"),
        .package(url: "https://github.com/awslabs/aws-sdk-swift", from: "1.8.44"),
        .package(url: "https://github.com/stasel/WebRTC", from: "158.0.0"),
    ],
    targets: [
        .target(
            name: "AgentPleaseFeature",
            dependencies: [
                .product(name: "OpenAPIRuntime", package: "swift-openapi-runtime"),
                .product(name: "OpenAPIURLSession", package: "swift-openapi-urlsession"),
                .product(name: "AWSBedrockRuntime", package: "aws-sdk-swift"),
                .product(name: "AWSSDKIdentity", package: "aws-sdk-swift"),
                .product(name: "WebRTC", package: "WebRTC"),
                .product(name: "WebRTCTransport", package: "apple-transport"),
            ],
            exclude: [
                "Routes/Auth/Tests",
                "Routes/Live/Tests",
                "Routes/RemoteAgent/Tests",
                "Routes/Settings/Tests",
            ],
            resources: [.process("Resources")],
            swiftSettings: [
                .enableUpcomingFeature("ApproachableConcurrency"),
            ],
            plugins: [
                .plugin(name: "OpenAPIGenerator", package: "swift-openapi-generator"),
            ]
        ),
        .testTarget(
            name: "AgentPleaseFeatureAuthTests",
            dependencies: ["AgentPleaseFeature"],
            path: "Sources/AgentPleaseFeature/Routes/Auth/Tests"
        ),
        .testTarget(
            name: "AgentPleaseFeatureLiveTests",
            dependencies: ["AgentPleaseFeature"],
            path: "Sources/AgentPleaseFeature/Routes/Live/Tests"
        ),
        .testTarget(
            name: "AgentPleaseFeatureRemoteAgentTests",
            dependencies: [
                "AgentPleaseFeature",
                .product(name: "WebRTCTransport", package: "apple-transport"),
            ],
            path: "Sources/AgentPleaseFeature/Routes/RemoteAgent/Tests"
        ),
        .testTarget(
            name: "AgentPleaseFeatureSettingsTests",
            dependencies: ["AgentPleaseFeature"],
            path: "Sources/AgentPleaseFeature/Routes/Settings/Tests"
        ),
    ]
)