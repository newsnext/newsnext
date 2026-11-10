import Foundation
import ImageIO
import UniformTypeIdentifiers
import WidgetKit

actor WidgetPublisher {
    private let client: DaemonClient
    private let store: WidgetStore
    private let images: WidgetImages

    init(client: DaemonClient, store: WidgetStore) {
        self.client = client
        self.store = store
        self.images = WidgetImages(client: client)
    }

    func sync() async throws -> WidgetCatalog {
        let generatedAt = Date().timeIntervalSince1970 * 1000
        let state = try await client.rpc("app.state")
        guard let faviconTemplate = state["settings"]?["general"]?["feedIcon"]?["template"]?.string else {
            throw WidgetDataError.invalid("Missing NewsNext Feed icon settings")
        }
        let references = try WidgetProjection.references(await client.action("board.list"))
        let summaries = try await client.action("liveCard.readSummaries", input: ["cardIds": .array(references.map { .string($0.id) })])
        var summaryByID: [String: WidgetJSON] = [:]
        for summary in summaries.array {
            guard let id = summary["cardId"]?.string, summaryByID[id] == nil else {
                throw WidgetDataError.invalid("Invalid LiveCard summary identity")
            }
            summaryByID[id] = summary
        }
        guard summaryByID.count == references.count else { throw WidgetDataError.invalid("Incomplete LiveCard summaries") }
        var cards: [String: LiveCardSnapshot] = [:]
        // SDK full reads and image requests stay bounded, independently of the
        // number of installed widgets. Cached reads never execute a Source.
        for offset in stride(from: 0, to: references.count, by: 4) {
            try Task.checkCancellation()
            let batch = Array(references[offset..<min(offset + 4, references.count)])
            let values = try await withThrowingTaskGroup(of: LiveCardSnapshot.self) { group in
                for reference in batch {
                    let summary = summaryByID[reference.id]!
                    group.addTask { [client, images] in
                        var read = try await client.action("liveCard.readSnapshot", input: ["cardId": .string(reference.id)])
                        var currentSummary = summary
                        if summary["loadedAt"]?.number != read["snapshot"]?["loadedAt"]?.number {
                            let refreshed = try await client.action("liveCard.readSummaries", input: ["cardIds": .array([.string(reference.id)])])
                            guard let updated = refreshed.array.first, updated["cardId"]?.string == reference.id else {
                                throw WidgetDataError.invalid("LiveCard disappeared during synchronization")
                            }
                            currentSummary = updated
                            if updated["loadedAt"]?.number != read["snapshot"]?["loadedAt"]?.number {
                                read = try await client.action("liveCard.readSnapshot", input: ["cardId": .string(reference.id)])
                                guard updated["loadedAt"]?.number == read["snapshot"]?["loadedAt"]?.number else {
                                    throw WidgetDataError.invalid("LiveCard changed during synchronization; keeping saved content")
                                }
                            }
                        }
                        var card = WidgetProjection.card(reference, summary: currentSummary, read: read)
                        let header = WidgetProjection.headerImages(reference, summary: currentSummary, faviconTemplate: faviconTemplate)
                        let feedID = reference.card["feedId"]?.string ?? ""
                        card.iconPNG = await images.load(header.icon, feedID: feedID)
                        card.badgePNG = await images.load(header.badge, feedID: feedID)
                        return card
                    }
                }
                var values: [LiveCardSnapshot] = []
                for try await value in group { values.append(value) }
                return values
            }
            for card in values { cards[card.id] = card }
        }
        // Commit only a complete read, so transport failure never erases the
        // previous catalog. A successful Board read also removes deleted cards.
        let catalog = WidgetCatalog(version: 1, environment: store.environment, generatedAt: generatedAt,
                                    cards: references.compactMap { cards[$0.id] })
        try Task.checkCancellation()
        if try store.write(catalog) { WidgetCenter.shared.reloadTimelines(ofKind: WidgetRuntime.kind) }
        return catalog
    }
}

private actor WidgetImages {
    private let client: DaemonClient
    private var cache: [String: (data: Data, expires: Date)] = [:]

    init(client: DaemonClient) { self.client = client }

    func load(_ address: String?, feedID: String) async -> Data? {
        guard let address, WidgetProjection.httpURL(address) != nil else { return nil }
        let key = "\(feedID)\n\(address)"
        let previous = cache[key]
        if let previous, previous.expires > .now { return previous.data }
        do {
            let data = try await client.data(path: "api/image", body: .object(["url": .string(address), "feedId": .string(feedID)]))
            guard let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceThumbnailMaxPixelSize: 96,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                  ] as CFDictionary) else { return previous?.data }
            let output = NSMutableData()
            guard let destination = CGImageDestinationCreateWithData(output, UTType.png.identifier as CFString, 1, nil) else { return previous?.data }
            CGImageDestinationAddImage(destination, image, nil)
            guard CGImageDestinationFinalize(destination), output.length <= 64 * 1024 else { return previous?.data }
            let png = output as Data
            if cache.count >= 128, let oldest = cache.min(by: { $0.value.expires < $1.value.expires })?.key { cache.removeValue(forKey: oldest) }
            cache[key] = (png, .now.addingTimeInterval(300))
            return png
        } catch { return previous?.data }
    }
}
