import Foundation

// A bounded presentation export; Feed execution and credentials stay in the daemon.
struct WidgetCatalog: Codable, Sendable {
    let version: Int
    let environment: String
    let generatedAt: Double
    let cards: [LiveCardSnapshot]
}

struct LiveCardSnapshot: Codable, Sendable, Identifiable, Equatable {
    let id: String
    let boardID: String
    let boardTitle: String
    let title: String
    let sourceTitle: String
    let color: String
    let presentation: LiveCardPresentation
    let items: [LiveCardItem]
    let sourceAvailable: Bool
    var iconPNG: Data?
    var badgePNG: Data?

    static func sample(at date: Date = .now, presentation: LiveCardPresentation = .ranking) -> LiveCardSnapshot {
        LiveCardSnapshot(id: "sample", boardID: "preview", boardTitle: "Preview", title: "Morning reading",
                        sourceTitle: "NewsNext", color: "blue", presentation: presentation, items: [
            "A calmer place for your daily sources",
            "Solid 2: fine-grained updates and familiar components",
            "把每天关注的信息放在一起，保留足够的上下文与清晰的阅读层次",
            "Small details make a better reading experience, even when a title wraps onto several lines",
            "Build a board around what matters to you",
            "Good interfaces leave room for the content",
        ].enumerated().map { index, title in
            LiveCardItem(
                title: title,
                url: URL(string: "https://example.com/articles/\(index + 1)")!,
                publishedAt: date.timeIntervalSince1970 * 1000 - Double(index) * 1_800_000
            )
        }, sourceAvailable: true)
    }
}

struct LiveCardItem: Codable, Sendable, Equatable {
    let title: String
    let url: URL
    let publishedAt: Double?

    func relativeTime(at date: Date, locale: String) -> String? {
        guard let publishedAt, publishedAt.isFinite, abs(publishedAt) <= 8_640_000_000_000_000 else { return nil }
        let difference = publishedAt / 1000 - date.timeIntervalSince1970
        let chinese = locale.hasPrefix("zh")
        let units: [(Double, String, String)] = [
            (31_536_000, "y", "年"), (2_592_000, "mo", "个月"), (604_800, "w", "周"),
            (86_400, "d", "天"), (3_600, "h", "小时"), (60, "m", "分钟"),
        ]
        guard let unit = units.first(where: { abs(difference) >= $0.0 }) else { return chinese ? "刚刚" : "Just now" }
        let count = Int((abs(difference) / unit.0).rounded())
        if chinese { return "\(count) \(unit.2)\(difference > 0 ? "后" : "前")" }
        return difference > 0 ? "in \(count)\(unit.1)" : "\(count)\(unit.1) ago"
    }
}

enum LiveCardPresentation: String, CaseIterable, Codable, Sendable {
    case ranking, list, timeline

    var label: String { rawValue.capitalized }
}
