import Foundation
import ImageIO
import UniformTypeIdentifiers
import WidgetKit

actor WidgetPublisher {
    private let client: DaemonClient
    private let store: WidgetStore
    private let images: WidgetImages
    private var snapshots: [String: (inputs: WidgetJSON, view: WidgetJSON)] = [:]

    init(client: DaemonClient, store: WidgetStore) {
        self.client = client
        self.store = store
        self.images = WidgetImages(client: client)
    }

    // nil performs the periodic/reconnect repair read. Event updates refresh
    // only changed content and cards whose saved inputs have changed.
    func sync(changedCardIDs: Set<String>? = nil) async throws -> WidgetCatalog {
        let generatedAt = Date().timeIntervalSince1970 * 1000
        let state = try await client.rpc("app.state")
        guard let faviconTemplate = state["settings"]?["general"]?["feedIcon"]?["template"]?.string else {
            throw WidgetDataError.invalid("Missing NewsNext Feed icon settings")
        }
        let references = try WidgetProjection.references(state: state)
        var cards: [String: LiveCardSnapshot] = [:]
        var nextSnapshots: [String: (inputs: WidgetJSON, view: WidgetJSON)] = [:]
        var retainedBytes = 0
        // SDK full reads and image requests stay bounded, independently of the
        // number of installed widgets. Cached reads never execute a Source.
        for offset in stride(from: 0, to: references.count, by: 4) {
            try Task.checkCancellation()
            let batch = Array(references[offset..<min(offset + 4, references.count)])
            let values = try await withThrowingTaskGroup(of: (LiveCardSnapshot, WidgetJSON, WidgetJSON).self) { group in
                for reference in batch {
                    let inputs = WidgetProjection.inputs(reference)
                    let retained = snapshots[reference.id]
                    let cached = changedCardIDs != nil && changedCardIDs?.contains(reference.id) != true && retained?.inputs == inputs ? retained?.view : nil
                    group.addTask { [client, images] in
                        let read: WidgetJSON
                        if let cached { read = cached }
                        else {
                            read = try await client.action("liveCard.readSnapshot", input: ["cardId": .string(reference.id)])
                            guard WidgetProjection.matchesInputs(read, inputs: inputs) else {
                                throw WidgetDataError.invalid("LiveCard inputs changed during Widget sync")
                            }
                        }
                        var card = WidgetProjection.card(reference, view: read)
                        let header = WidgetProjection.headerImages(reference, view: read, faviconTemplate: faviconTemplate)
                        let feedID = reference.card["feedId"]?.string ?? ""
                        card.iconPNG = await images.load(header.icon, feedID: feedID)
                        card.badgePNG = await images.load(header.badge, feedID: feedID)
                        return (card, inputs, read)
                    }
                }
                var values: [(LiveCardSnapshot, WidgetJSON, WidgetJSON)] = []
                for try await value in group { values.append(value) }
                return values
            }
            for (card, inputs, read) in values {
                cards[card.id] = card
                let retained = WidgetProjection.retainedView(read)
                let bytes = try JSONEncoder().encode(WidgetJSON.array([inputs, retained])).count
                if bytes <= 256 * 1024, retainedBytes + bytes <= 4 * 1024 * 1024 {
                    nextSnapshots[card.id] = (inputs, retained)
                    retainedBytes += bytes
                }
            }
        }
        // Commit only a complete read, so transport failure never erases the
        // previous catalog. A successful Board read also removes deleted cards.
        let catalog = WidgetCatalog(version: 1, environment: store.environment, generatedAt: generatedAt,
                                    cards: references.compactMap { cards[$0.id] })
        try Task.checkCancellation()
        if try store.write(catalog) { WidgetCenter.shared.reloadTimelines(ofKind: WidgetRuntime.kind) }
        snapshots = nextSnapshots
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
