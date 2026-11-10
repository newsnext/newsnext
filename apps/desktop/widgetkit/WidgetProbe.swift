import AppKit
import SwiftUI

@main @MainActor struct WidgetProbe {
    static func main() async throws {
        let arguments = CommandLine.arguments
        if arguments.count == 3 && arguments[1] == "--render" {
            try renderPreviews(to: URL(fileURLWithPath: arguments[2], isDirectory: true))
        } else if arguments.count == 4 && arguments[1] == "--render-card" {
            let catalog = try WidgetStore.shared().read()
            guard let card = catalog.cards.first(where: { $0.id == arguments[2] }) else {
                throw WidgetDataError.invalid("The requested LiveCard is not in the saved catalog")
            }
            try renderPreviews(to: URL(fileURLWithPath: arguments[3], isDirectory: true), cards: [card])
        } else if arguments.count == 3 && arguments[1] == "--sync" {
            let store = try WidgetStore.shared()
            let publisher = WidgetPublisher(client: try connection(), store: store)
            let catalog = try await publisher.sync()
            try renderPreviews(to: URL(fileURLWithPath: arguments[2], isDirectory: true), cards: catalog.cards)
            let summary = catalog.cards.map { ["id": $0.id, "title": $0.title, "source": $0.sourceTitle,
                                                "presentation": $0.presentation.rawValue, "items": String($0.items.count)] }
            let data = try JSONSerialization.data(withJSONObject: ["catalog": store.catalogURL.path, "cards": summary], options: [.sortedKeys])
            print(String(decoding: data, as: UTF8.self))
        } else if arguments.count == 2 && arguments[1] == "--read-shared" {
            let catalog = try WidgetStore.shared().read()
            print("Shared catalog: \(catalog.cards.count) LiveCards, \(catalog.cards.reduce(0) { $0 + $1.items.count }) items")
        } else {
            throw WidgetDataError.invalid("Usage: WidgetProbe [--render DIRECTORY | --render-card ID DIRECTORY | --sync DIRECTORY | --read-shared]")
        }
    }

    private static func connection() throws -> DaemonClient {
        let input = try JSONDecoder().decode(WidgetJSON.self, from: FileHandle.standardInput.readDataToEndOfFile())
        return try DaemonClient(backend: input["backend"]?.string ?? "", token: input["token"]?.string ?? "")
    }

    private static func renderPreviews(to directory: URL, cards: [LiveCardSnapshot]? = nil) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let date = Date()
        let previews = cards ?? LiveCardPresentation.allCases.map { LiveCardSnapshot.sample(at: date, presentation: $0) }
        let presentations = LiveCardPresentation.allCases.filter { type in
            previews.contains { $0.presentation == type && !$0.items.isEmpty }
        }
        for scheme in [ColorScheme.light, .dark] {
            for presentation in presentations {
                guard let card = previews.first(where: { $0.presentation == presentation && !$0.items.isEmpty }) else { continue }
                let renderer = ImageRenderer(content:
                    LiveCardView(snapshot: card, date: date)
                        .frame(width: 344, height: 344)
                        .background(LiveCardOuterBackground(color: card.color))
                        .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                        .environment(\.colorScheme, scheme)
                )
                renderer.scale = 2
                guard let image = renderer.cgImage else { throw CocoaError(.coderInvalidValue) }
                let bitmap = NSBitmapImageRep(cgImage: image)
                guard let data = bitmap.representation(using: .png, properties: [:]) else { throw CocoaError(.coderInvalidValue) }
                let name = "\(scheme == .dark ? "dark" : "light")-large-\(presentation.rawValue).png"
                try data.write(to: directory.appendingPathComponent(name), options: .atomic)
            }
        }
        let sections = ["light", "dark"].map { appearance in
            let figures = presentations.map { presentation in
                "<figure><img src=\"\(appearance)-large-\(presentation.rawValue).png\" alt=\"\(appearance) \(presentation.rawValue)\"/><figcaption>\(presentation.label)</figcaption></figure>"
            }.joined()
            return "<section><h2>\(appearance)</h2><div class=\"row\">\(figures)</div></section>"
        }.joined()
        let description = cards == nil ? "Fixed visual samples" : "Saved data from the running NewsNext development daemon"
        let html = """
        <!doctype html><html lang="en"><meta charset="utf-8"><title>NewsNext LiveCard · WidgetKit</title>
        <style>body{font:15px system-ui;margin:32px;color:#404040;background:#f7f7f7}.row{display:flex;gap:24px;overflow:auto;padding-bottom:20px}figure{margin:0;flex:none}img{display:block;width:344px;height:auto}figcaption{margin:12px 0;color:#737373}h2{margin-top:40px}section:nth-of-type(2){padding:24px;background:#171717;color:#d4d4d4;border-radius:24px}</style>
        <h1>LiveCard · WidgetKit</h1><p>\(description). Large widgets only. Native SwiftUI renders; system desktop appearance is verified separately.</p>\(sections)</html>
        """
        try Data(html.utf8).write(to: directory.appendingPathComponent("index.html"), options: .atomic)
    }
}
