import AppIntents
import AppKit

// Run the explicit user action in the extension and use the system URL handler
// so an article opens in the default browser without activating NewsNext.
struct OpenArticleIntent: AppIntent {
    static var title: LocalizedStringResource { "Open in browser" }
    static var openAppWhenRun: Bool { false }
    static var isDiscoverable: Bool { false }

    @Parameter(title: "URL") var url: URL

    init() {}
    init(url: URL) { self.url = url }

    @MainActor func perform() async throws -> some IntentResult {
        guard WidgetProjection.httpURL(url.absoluteString) != nil,
              NSWorkspace.shared.open(url) else {
            throw WidgetDataError.invalid("Could not open the article in the browser")
        }
        return .result()
    }
}
