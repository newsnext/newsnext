import Foundation

struct WidgetCardReference: Sendable {
    let card: WidgetJSON
    let boardID: String
    let boardTitle: String
    var id: String { card["cardId"]?.string ?? "" }
}

enum WidgetProjection {
    static let colors = ["red", "pink", "fuchsia", "purple", "indigo", "blue", "cyan", "teal", "green", "amber", "orange", "slate"]

    static func references(state: WidgetJSON) throws -> [WidgetCardReference] {
        guard let data = state["data"], case .array(let order)? = data["boardOrder"], order.count <= 100,
              case .object(let boards)? = data["boards"], case .object(let cards)? = data["liveCards"] else {
            throw WidgetDataError.invalid("Invalid NewsNext Workspace")
        }
        var references: [WidgetCardReference] = []
        for id in order {
            guard let boardID = id.string, !boardID.isEmpty, let board = boards[boardID],
                  case .array(let ids)? = board["nowLayer"]?["liveCards"] else {
                throw WidgetDataError.invalid("Invalid NewsNext Board")
            }
            for id in ids {
                guard let id = id.string, !id.isEmpty, case .object(var card)? = cards[id], references.count < 256 else {
                    throw WidgetDataError.invalid("Invalid or oversized LiveCard catalog")
                }
                card["cardId"] = .string(id)
                references.append(WidgetCardReference(card: .object(card), boardID: boardID, boardTitle: board["name"]?.string ?? ""))
            }
        }
        guard Set(references.map(\.id)).count == references.count else {
            throw WidgetDataError.invalid("Duplicate LiveCards in the Workspace")
        }
        return references
    }

    static func inputs(_ reference: WidgetCardReference) -> WidgetJSON {
        var fields: [String: WidgetJSON] = ["feedId": reference.card["feedId"] ?? .null,
                                            "params": reference.card["patch"]?["params"] ?? .object([:])]
        if let initial = reference.card["initialMetadata"] { fields["initialMetadata"] = initial }
        return .object(fields)
    }

    static func matchesInputs(_ view: WidgetJSON, inputs: WidgetJSON) -> Bool {
        guard let key = view["inputKey"]?.string,
              let saved = try? JSONDecoder().decode(WidgetJSON.self, from: Data(key.utf8)) else { return false }
        return saved == .array([inputs])
    }

    // Retain only fields used by the native projection, never full article
    // bodies, request parameters or the rest of a potentially large Feed.
    static func retainedView(_ view: WidgetJSON) -> WidgetJSON {
        let items = view["content"]?["items"]?.array ?? []
        var metadata: [String: WidgetJSON] = ["type": .string(presentation(items, declared: view["metadata"]?["type"]).rawValue)]
        for key in ["title", "icon"] { metadata[key] = view["metadata"]?[key] }
        var source: [String: WidgetJSON] = [:]
        for key in ["title", "color", "icon", "baseUrl"] { source[key] = view["feed"]?["source"]?[key] }
        var retained: [String: WidgetJSON] = [
            "definitionStatus": view["definitionStatus"] ?? .null,
            "metadata": .object(metadata),
            "content": .object(["items": .array(items.prefix(12).map { item in
                var fields: [String: WidgetJSON] = [:]
                for key in ["title", "url", "publishedAt"] { fields[key] = item[key] }
                return .object(fields)
            })]),
        ]
        if view["feed"]?["source"] != nil { retained["feed"] = .object(["source": .object(source)]) }
        return .object(retained)
    }

    private static func presentation(_ items: [WidgetJSON], declared: WidgetJSON?) -> LiveCardPresentation {
        if let declared = declared?.string, let type = LiveCardPresentation(rawValue: declared) { return type }
        let timestamps = items.compactMap { $0["publishedAt"]?.number }
        let descending = zip(timestamps, timestamps.dropFirst()).allSatisfy { $0 >= $1 }
        return !items.isEmpty && timestamps.count == items.count && descending ? .timeline : .list
    }

    static func card(_ reference: WidgetCardReference, view: WidgetJSON) -> LiveCardSnapshot {
        let content = view["content"]
        let source = view["feed"]?["source"] ?? reference.card["source"] ?? .null
        // The daemon resolves automatic metadata; personal overrides stay on
        // the LiveCard, matching the main application's presentation boundary.
        let metadata = view["metadata"] ?? .null
        let overrides = reference.card["patch"]?["metadata"] ?? .null
        let sourceTitle = source["title"]?.string ?? reference.card["feedId"]?.string ?? "LiveCard"
        let title = (overrides["title"] ?? metadata["title"])?.feedText ?? ""
        let color = source["color"]?.string ?? "blue"
        let rawItems = content?["items"]?.array ?? []
        let presentation = presentation(rawItems, declared: overrides["type"] ?? metadata["type"])
        let items = rawItems.prefix(12).compactMap { item -> LiveCardItem? in
            let text = item["title"]?.feedText ?? ""
            guard !text.isEmpty, let url = httpURL(item["url"]?.string) else { return nil }
            return LiveCardItem(title: String(text.prefix(2000)), url: url, publishedAt: item["publishedAt"]?.number)
        }
        return LiveCardSnapshot(
            id: reference.id, boardID: reference.boardID, boardTitle: reference.boardTitle,
            title: title.isEmpty ? sourceTitle : String(title.prefix(300)), sourceTitle: sourceTitle,
            color: colors.contains(color) ? color : "blue", presentation: presentation, items: items,
            sourceAvailable: view["definitionStatus"] != .string("missing")
        )
    }

    static func headerImages(_ reference: WidgetCardReference, view: WidgetJSON, faviconTemplate: String) -> (icon: String?, badge: String?) {
        let source = view["feed"]?["source"] ?? reference.card["source"]
        let metadata = view["metadata"]
        let overrides = reference.card["patch"]?["metadata"]
        // Match resolveFeedIcon and resolveLiveCardMetadata: collection artwork
        // belongs in the badge; the Source uses its icon or the shared favicon service.
        let icon = source?["icon"]?.string.flatMap { $0.isEmpty ? nil : $0 } ?? favicon(source?["baseUrl"]?.string, template: faviconTemplate)
        let badge = (overrides?["badge"] ?? metadata?["icon"])?.string
        return (icon: icon, badge: badge == icon ? nil : badge)
    }

    private static func favicon(_ baseUrl: String?, template: String) -> String? {
        guard let baseUrl, let url = httpURL(baseUrl), let host = url.host,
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
