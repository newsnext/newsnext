// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "NewsNextWidgetData",
    platforms: [.macOS(.v14)],
    targets: [
        .target(name: "WidgetData", path: ".",
                exclude: ["LiveCardAppearance.swift", "LiveCardView.swift", "LiveCardWidget.swift", "WidgetLinks.swift", "WidgetBridge.swift", "WidgetProbe.swift", "WidgetPublisher.swift", "Tests"],
                sources: ["WidgetRuntime.swift", "LiveCardSnapshot.swift", "WidgetJSON.swift", "WidgetProjection.swift", "WidgetStore.swift", "DaemonClient.swift"]),
        .testTarget(name: "WidgetDataTests", dependencies: ["WidgetData"], path: "Tests"),
    ]
)
