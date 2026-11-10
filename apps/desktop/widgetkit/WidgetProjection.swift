import Foundation

struct WidgetCardReference: Sendable {
    let card: WidgetJSON
    let boardID: String
    let boardTitle: String
    var id: String { card["cardId"]?.string ?? "" }
}

enum WidgetProjection {
    static let colors = ["red", "pink", "fuchsia", "purple", "indigo", "blue", "cyan", "teal", "green", "amber", "orange", "slate"]

    static func references(_ boards: WidgetJSON) throws -> [WidgetCardReference] {
        guard case .array(let entries) = boards, entries.count <= 100 else {
            throw WidgetDataError.invalid("Invalid NewsNext Board catalog")
        }
        let references = entries.flatMap { board in
            (board["nowLayer"]?["liveCards"]?.array ?? []).map {
                WidgetCardReference(card: $0, boardID: board["id"]?.string ?? "", boardTitle: board["name"]?.string ?? "")
            }
        }
        guard references.count <= 256, Set(references.map(\.id)).count == references.count,
              references.allSatisfy({ !$0.id.isEmpty && !$0.boardID.isEmpty }) else {
            throw WidgetDataError.invalid("Invalid or oversized LiveCard catalog")
        }
        return references
    }

    static func card(_ reference: WidgetCardReference, summary: WidgetJSON, read: WidgetJSON) -> LiveCardSnapshot {
        let snapshot = read["snapshot"]
        let result = snapshot?["result"]
        let source = summary["feed"]?["source"] ?? reference.card["source"] ?? .null
        // The daemon resolves automatic metadata; personal overrides stay on
        // the LiveCard, matching the main application's presentation boundary.
        let metadata = summary["metadata"] ?? .null
        let overrides = reference.card["patch"]?["metadata"] ?? .null
        let sourceTitle = source["title"]?.string ?? reference.card["feedId"]?.string ?? "LiveCard"
        let title = (overrides["title"] ?? metadata["title"])?.feedText ?? ""
        let color = source["color"]?.string ?? "blue"
        let rawItems = result?["items"]?.array ?? []
        let presentation: LiveCardPresentation
        if let declared = (overrides["type"] ?? metadata["type"])?.string, let type = LiveCardPresentation(rawValue: declared) {
            presentation = type
        } else {
            let timestamps = rawItems.compactMap { $0["publishedAt"]?.number }
            let descending = zip(timestamps, timestamps.dropFirst()).allSatisfy { $0 >= $1 }
            presentation = !rawItems.isEmpty && timestamps.count == rawItems.count && descending ? .timeline : .list
        }
        let items = rawItems.prefix(12).compactMap { item -> LiveCardItem? in
            let text = item["title"]?.feedText ?? ""
            guard !text.isEmpty, let url = httpURL(item["url"]?.string) else { return nil }
            return LiveCardItem(title: String(text.prefix(2000)), url: url, publishedAt: item["publishedAt"]?.number)
        }
        return LiveCardSnapshot(
            id: reference.id, boardID: reference.boardID, boardTitle: reference.boardTitle,
            title: title.isEmpty ? sourceTitle : String(title.prefix(300)), sourceTitle: sourceTitle,
            color: colors.contains(color) ? color : "blue", presentation: presentation, items: items,
            sourceAvailable: summary["definitionAvailable"] != .bool(false)
        )
    }

    static func headerImages(_ reference: WidgetCardReference, summary: WidgetJSON, faviconTemplate: String) -> (icon: String?, badge: String?) {
        let source = summary["feed"]?["source"] ?? reference.card["source"]
        let metadata = summary["metadata"]
        let overrides = reference.card["patch"]?["metadata"]
        let home = (overrides?["home"] ?? metadata?["url"])?.string
        // Match resolveFeedIcon and resolveLiveCardMetadata: collection artwork
        // belongs in the badge; the Source uses its icon or the shared favicon service.
        let icon = source?["icon"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? favicon(home, template: faviconTemplate)
        let badge = (overrides?["badge"] ?? metadata?["icon"])?.string
        return (icon: icon, badge: badge == icon ? nil : badge)
    }

    private static func favicon(_ home: String?, template: String) -> String? {
        guard let home, let url = httpURL(home), let host = url.host,
              !template.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false) else { return nil }
        components.path = ""
        components.query = nil
        components.fragment = nil
        let allowed = CharacterSet(charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()")
        guard let origin = components.url?.absoluteString.addingPercentEncoding(withAllowedCharacters: allowed),
              let fullURL = url.absoluteString.addingPercentEncoding(withAllowedCharacters: allowed) else { return nil }
        let address = template.replacingOccurrences(of: "{hostname}", with: host)
            .replacingOccurrences(of: "{origin}", with: origin)
            .replacingOccurrences(of: "{url}", with: fullURL)
        return httpURL(address)?.absoluteString
    }

    static func httpURL(_ value: String?) -> URL? {
        guard let value, let url = URL(string: value), let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, ["https", "http"].contains(url.scheme?.lowercased() ?? "") else { return nil }
        return url
    }
}
