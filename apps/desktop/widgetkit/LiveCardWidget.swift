import AppIntents
import SwiftUI
import WidgetKit

struct LiveCardEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation { "LiveCard" }
    static var defaultQuery: LiveCardEntityQuery { LiveCardEntityQuery() }
    let id: String
    let title: String
    let boardID: String
    let boardTitle: String
    var displayRepresentation: DisplayRepresentation {
        DisplayRepresentation(title: "\(title)", subtitle: "\(boardTitle)")
    }
}

struct LiveCardEntityQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [LiveCardEntity] {
        let entities = try catalog()
        return identifiers.compactMap { id in entities.first { $0.id == id } }
    }
    func suggestedEntities() async throws -> IntentItemCollection<LiveCardEntity> {
        collection(try catalog())
    }
    func entities(matching string: String) async throws -> IntentItemCollection<LiveCardEntity> {
        let words = string.split(whereSeparator: \.isWhitespace).map(String.init)
        return collection(try catalog().filter { entity in
            let text = "\(entity.title) \(entity.boardTitle)"
            return words.allSatisfy { text.localizedStandardContains($0) }
        })
    }
    func defaultResult() async -> LiveCardEntity? { try? catalog().first }

    private func catalog() throws -> [LiveCardEntity] {
        try WidgetStore.shared().read().cards.map {
            LiveCardEntity(id: $0.id, title: "\($0.sourceTitle) · \($0.title)", boardID: $0.boardID, boardTitle: $0.boardTitle)
        }
    }

    private func collection(_ entities: [LiveCardEntity]) -> IntentItemCollection<LiveCardEntity> {
        var boards = Set<String>()
        let sections = entities.compactMap { entity -> IntentItemSection<LiveCardEntity>? in
            guard boards.insert(entity.boardID).inserted else { return nil }
            return IntentItemSection("\(entity.boardTitle)", items: entities.filter { $0.boardID == entity.boardID })
        }
        return IntentItemCollection(sections: sections)
    }
}

struct LiveCardConfiguration: WidgetConfigurationIntent {
    static var title: LocalizedStringResource { "LiveCard" }
    static var description: IntentDescription { "Choose a LiveCard from your NewsNext Boards." }

    @Parameter(title: "LiveCard")
    var card: LiveCardEntity?
}

struct LiveCardEntry: TimelineEntry {
    let date: Date
    let snapshot: LiveCardSnapshot?
    var message: String?
}

struct LiveCardProvider: AppIntentTimelineProvider {
    func placeholder(in context: Context) -> LiveCardEntry {
        LiveCardEntry(date: .now, snapshot: .sample())
    }

    func snapshot(for configuration: LiveCardConfiguration, in context: Context) async -> LiveCardEntry {
        do {
            let cards = try WidgetStore.shared().read().cards
            let card = configuration.card.map { selected in cards.first { $0.id == selected.id } } ?? cards.first
            return LiveCardEntry(date: .now, snapshot: card,
                                 message: card == nil ? "Open NewsNext to sync or choose another LiveCard." : nil)
        } catch {
            return LiveCardEntry(date: .now, snapshot: nil, message: "Open NewsNext to sync your LiveCards.")
        }
    }

    func timeline(for configuration: LiveCardConfiguration, in context: Context) async -> Timeline<LiveCardEntry> {
        let entry = await snapshot(for: configuration, in: context)
        return Timeline(entries: [entry], policy: .after(entry.date.addingTimeInterval(15 * 60)))
    }
}

private struct LiveCardWidgetView: View {
    let entry: LiveCardEntry
    var body: some View {
        Group {
            if let card = entry.snapshot {
                LiveCardView(snapshot: card, date: entry.date)
            } else {
                VStack(alignment: .leading, spacing: 12) {
                    Text("NewsNext").font(.headline)
                    Text(entry.message ?? "Choose a LiveCard").font(.callout).foregroundStyle(.secondary)
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).padding(16)
            }
        }
        .containerBackground(for: .widget) { LiveCardOuterBackground(color: entry.snapshot?.color ?? "blue") }
    }
}

@main struct NewsNextLiveCardWidget: Widget {
    let kind = WidgetRuntime.kind

    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: kind, intent: LiveCardConfiguration.self, provider: LiveCardProvider()) { entry in
            LiveCardWidgetView(entry: entry)
        }
        .configurationDisplayName("NewsNext LiveCard")
        .description("Follow a LiveCard from your NewsNext Boards.")
        .supportedFamilies([.systemLarge])
        .contentMarginsDisabled()
        .containerBackgroundRemovable(false)
    }
}

#Preview(as: .systemLarge) {
    NewsNextLiveCardWidget()
} timeline: {
    LiveCardEntry(date: .now, snapshot: .sample())
}
