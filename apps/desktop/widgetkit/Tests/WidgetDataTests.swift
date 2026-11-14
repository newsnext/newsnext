import Foundation
import XCTest
@testable import WidgetData

final class WidgetDataTests: XCTestCase {
    private func json(_ text: String) throws -> WidgetJSON {
        try JSONDecoder().decode(WidgetJSON.self, from: Data(text.utf8))
    }

    private func reference() throws -> WidgetCardReference {
        let card = try json(#"{"cardId":"card","feedId":"source:feed","source":{"title":"Source","color":"red"},"patch":{"params":{"token":"never-export-this-parameter"}}}"#)
        return WidgetCardReference(card: card, boardID: "board", boardTitle: "Board")
    }

    func testOrderedTitleEntitiesAndEmptySegments() throws {
        let title = try json(#"[" One ",{"name":"Two","url":"https://example.com"}," ",{"name":"Three"}]"#)
        XCTAssertEqual(title.feedText, "One · Two · Three")
    }

    func testUsesResolvedMetadataAndAbsolutePublicationTime() throws {
        let view = try json(#"{"definitionStatus":"available","metadata":{"title":["User title"],"type":"ranking"},"content":{"items":[{"title":["First",{"name":"Entity"}],"url":"https://example.com/1","publishedAt":1200}]}}"#)
        let card = try WidgetProjection.card(reference(), view: view)
        XCTAssertEqual(card.title, "User title")
        XCTAssertEqual(card.presentation, .ranking)
        XCTAssertEqual(card.color, "red")
        XCTAssertEqual(card.items.first?.title, "First · Entity")
        XCTAssertEqual(card.items.first?.publishedAt, 1200)
        XCTAssertFalse(String(decoding: try JSONEncoder().encode(card), as: UTF8.self).contains("never-export-this-parameter"))
    }

    func testWorkspaceReferencesUseOneConsistentStateSnapshot() throws {
        let state = try json(#"{"data":{"boardOrder":["second","first"],"boards":{"first":{"name":"First","nowLayer":{"liveCards":["one"]}},"second":{"name":"Second","nowLayer":{"liveCards":["two"]}}},"liveCards":{"one":{"feedId":"source:one"},"two":{"feedId":"source:two"}}}}"#)
        let references = try WidgetProjection.references(state: state)
        XCTAssertEqual(references.map(\.id), ["two", "one"])
        XCTAssertEqual(references.map(\.boardTitle), ["Second", "First"])
        XCTAssertEqual(references[0].card["feedId"]?.string, "source:two")
        XCTAssertThrowsError(try WidgetProjection.references(state: json(#"{"data":{"boardOrder":["missing"],"boards":{},"liveCards":{}}}"#)))
    }

    func testSnapshotInputsRejectConcurrentParameterChangesButKeepPersonalPresentation() throws {
        let reference = try reference()
        let inputs = WidgetProjection.inputs(reference)
        let key = String(decoding: try JSONEncoder().encode(WidgetJSON.array([inputs])), as: UTF8.self)
        let view = WidgetJSON.object(["inputKey": .string(key)])
        XCTAssertTrue(WidgetProjection.matchesInputs(view, inputs: inputs))
        let changed = try json(#"{"cardId":"card","feedId":"source:feed","patch":{"params":{"token":"changed"}}}"#)
        XCTAssertFalse(WidgetProjection.matchesInputs(view, inputs: WidgetProjection.inputs(WidgetCardReference(card: changed, boardID: "board", boardTitle: "Board"))))
        let renamed = try json(#"{"cardId":"card","feedId":"source:feed","patch":{"params":{"token":"never-export-this-parameter"},"metadata":{"title":["Personal"]}}}"#)
        XCTAssertTrue(WidgetProjection.matchesInputs(view, inputs: WidgetProjection.inputs(WidgetCardReference(card: renamed, boardID: "board", boardTitle: "Renamed"))))
    }

    func testRetainedProjectionKeepsPresentationWithoutArticleBodies() throws {
        var items = (0..<12).map { index in
            WidgetJSON.object(["title": .string("Item \(index)"), "url": .string("https://example.com/\(index)"),
                               "publishedAt": .number(Double(100 - index)), "content": .string(String(repeating: "body", count: 1000))])
        }
        // A late untimestamped item makes the full Feed a list. Trimming the
        // native cache must not turn its first twelve rows into a timeline.
        items.append(.object(["title": .string("Last"), "url": .string("https://example.com/last")]))
        let view = WidgetJSON.object(["content": .object(["items": .array(items)])])
        let retained = WidgetProjection.retainedView(view)
        let reference = try reference()
        XCTAssertEqual(WidgetProjection.card(reference, view: retained), WidgetProjection.card(reference, view: view))
        XCTAssertEqual(retained["content"]?["items"]?.array.count, 12)
        XCTAssertNil(retained["content"]?["items"]?.array.first?["content"])
        XCTAssertNil(retained["feed"])
    }

    func testPersonalTitleAndPresentationOverrideAutomaticMetadata() throws {
        let card = try json(#"{"cardId":"card","feedId":"source:feed","patch":{"metadata":{"title":["Personal title"],"type":"list"}}}"#)
        let reference = WidgetCardReference(card: card, boardID: "board", boardTitle: "Board")
        let view = try json(#"{"metadata":{"title":["Automatic title"],"type":"ranking"}}"#)
        let snapshot = WidgetProjection.card(reference, view: view)
        XCTAssertEqual(snapshot.title, "Personal title")
        XCTAssertEqual(snapshot.presentation, .list)
    }

    func testResolvedSourceOverridesCapturedSource() throws {
        let view = try json(#"{"feed":{"source":{"title":"Current Source","color":"blue","icon":"https://example.com/current.png"}},"metadata":{},"content":{"items":[]}}"#)
        let reference = try reference()
        let card = WidgetProjection.card(reference, view: view)
        XCTAssertEqual(card.sourceTitle, "Current Source")
        XCTAssertEqual(card.title, "Current Source")
        XCTAssertEqual(card.color, "blue")
        XCTAssertEqual(WidgetProjection.headerImages(reference, view: view, faviconTemplate: "").icon, "https://example.com/current.png")
    }

    func testHeaderKeepsSourceIconAndResolvesPersonalFeedBadge() throws {
        let view = try json(#"{"feed":{"source":{"icon":"https://example.com/source.png"}},"metadata":{"icon":"https://example.com/feed.png"}}"#)
        let automatic = try WidgetProjection.headerImages(reference(), view: view, faviconTemplate: "")
        XCTAssertEqual(automatic.icon, "https://example.com/source.png")
        XCTAssertEqual(automatic.badge, "https://example.com/feed.png")

        for badge in ["https://example.com/personal.png", ""] {
            let card = try json("{\"cardId\":\"card\",\"patch\":{\"metadata\":{\"badge\":\"\(badge)\"}}}")
            let reference = WidgetCardReference(card: card, boardID: "board", boardTitle: "Board")
            let header = WidgetProjection.headerImages(reference, view: view, faviconTemplate: "")
            XCTAssertEqual(header.icon, automatic.icon)
            XCTAssertEqual(header.badge, badge)
        }
        XCTAssertNil(try WidgetProjection.headerImages(reference(), view: .null, faviconTemplate: "").badge)
        let duplicate = try json(#"{"feed":{"source":{"icon":"https://example.com/source.png"}},"metadata":{"icon":"https://example.com/source.png"}}"#)
        XCTAssertNil(try WidgetProjection.headerImages(reference(), view: duplicate, faviconTemplate: "").badge)
    }

    func testMissingSourceIconUsesSharedFaviconSettingsAndCollectionArtworkStaysInBadge() throws {
        let view = try json(#"{"feed":{"source":{"baseUrl":"https://app.folo.is/timeline/list"}},"metadata":{"icon":"https://example.com/ai.png","url":"https://collection.example/feed"}}"#)
        let reference = try reference()
        let header = WidgetProjection.headerImages(reference, view: view, faviconTemplate: "https://favicon.example/{hostname}?larger=true")
        XCTAssertEqual(header.icon, "https://favicon.example/app.folo.is?larger=true")
        XCTAssertEqual(header.badge, "https://example.com/ai.png")
        let custom = WidgetProjection.headerImages(reference, view: view, faviconTemplate: "https://favicon.example/?origin={origin}&url={url}")
        XCTAssertEqual(custom.icon, "https://favicon.example/?origin=https%3A%2F%2Fapp.folo.is&url=https%3A%2F%2Fapp.folo.is%2Ftimeline%2Flist")
        XCTAssertNil(WidgetProjection.headerImages(reference, view: view, faviconTemplate: "").icon)
        let card = try json(#"{"cardId":"card","patch":{"metadata":{"home":"https://personal.example/feed"}}}"#)
        let personal = WidgetCardReference(card: card, boardID: "board", boardTitle: "Board")
        XCTAssertEqual(WidgetProjection.headerImages(personal, view: view, faviconTemplate: "https://favicon.example/{hostname}").icon, "https://favicon.example/app.folo.is")
        let noBaseUrl = try json(#"{"metadata":{"url":"https://collection.example/feed"}}"#)
        XCTAssertNil(WidgetProjection.headerImages(personal, view: noBaseUrl, faviconTemplate: "https://favicon.example/{hostname}").icon)
    }

    func testTimelineInferenceRequiresEveryItemInDescendingOrder() throws {
        func project(_ timestamps: String) throws -> LiveCardSnapshot {
            let view = try json("{\"metadata\":{\"title\":[\"Timeline\"]},\"content\":{\"items\":[\(timestamps)]}}")
            return try WidgetProjection.card(reference(), view: view)
        }
        let recent = #"{"title":["A"],"url":"https://example.com/1","publishedAt":2000}"#
        let earlier = #"{"title":["B"],"url":"https://example.com/2","publishedAt":1000}"#
        let missing = #"{"title":["B"],"url":"https://example.com/2"}"#
        XCTAssertEqual(try project("\(recent),\(earlier)").presentation, .timeline)
        XCTAssertEqual(try project("\(earlier),\(recent)").presentation, .list)
        XCTAssertEqual(try project("\(recent),\(missing)").presentation, .list)
        XCTAssertEqual(try project("\(recent),\(recent)").presentation, .timeline)
    }

    func testUnavailableSourceRetainsItsSavedContentAndRejectsUnsafeLinks() throws {
        let view = try json(#"{"definitionStatus":"missing","metadata":{},"content":{"items":[{"title":["Unsafe"],"url":"javascript:alert(1)"},{"title":["Retained"],"url":"https://example.com/saved"}]}}"#)
        let card = try WidgetProjection.card(reference(), view: view)
        XCTAssertFalse(card.sourceAvailable)
        XCTAssertEqual(card.items.map(\.title), ["Retained"])
        XCTAssertEqual(card.items.first?.url.absoluteString, "https://example.com/saved")
    }

    func testRelativeTimeDoesNotInventDatesAndRoundsLikeWeb() {
        let now = Date(timeIntervalSince1970: 1_000_000)
        let missing = LiveCardItem(title: "Untimed", url: URL(string: "https://example.com")!, publishedAt: nil)
        let dated = LiveCardItem(title: "Dated", url: missing.url, publishedAt: (now.timeIntervalSince1970 - 90 * 60) * 1000)
        XCTAssertNil(missing.relativeTime(at: now, locale: "en"))
        XCTAssertEqual(dated.relativeTime(at: now, locale: "en"), "2h ago")
        XCTAssertEqual(dated.relativeTime(at: now, locale: "zh-CN"), "2 小时前")
        let invalid = LiveCardItem(title: "Invalid", url: missing.url, publishedAt: 1e100)
        XCTAssertNil(invalid.relativeTime(at: now, locale: "en"))
    }

    func testAtomicStorePreservesContentOnFailedWriteAndSkipsUnchangedData() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = WidgetStore(directory: directory, environment: "development")
        let sample = LiveCardSnapshot.sample(at: Date(timeIntervalSince1970: 1000))
        let catalog = WidgetCatalog(version: 1, environment: "development", generatedAt: 1, cards: [sample])
        XCTAssertTrue(try store.write(catalog))
        let original = try Data(contentsOf: store.catalogURL)
        XCTAssertFalse(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 2, cards: [sample])))
        XCTAssertEqual(try Data(contentsOf: store.catalogURL), original)
        let oversized = LiveCardSnapshot(id: "huge", boardID: "board", boardTitle: "Board", title: String(repeating: "x", count: WidgetStore.maximumBytes + 1), sourceTitle: "Source", color: "red", presentation: .list, items: [], sourceAvailable: true)
        XCTAssertThrowsError(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 3, cards: [oversized])))
        XCTAssertEqual(try Data(contentsOf: store.catalogURL), original)
    }

    func testStoreRejectsForeignEnvironmentAndDuplicateCards() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let store = WidgetStore(directory: directory, environment: "development")
        let sample = LiveCardSnapshot.sample()
        for catalog in [
            WidgetCatalog(version: 1, environment: "production", generatedAt: 1, cards: [sample]),
            WidgetCatalog(version: 1, environment: "development", generatedAt: 1, cards: [sample, sample]),
        ] {
            try JSONEncoder().encode(catalog).write(to: store.catalogURL)
            XCTAssertThrowsError(try store.read())
        }
    }

    func testBadgeIsPersistedBoundedAndRemovable() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = WidgetStore(directory: directory, environment: "development")
        var card = LiveCardSnapshot.sample()
        card.badgePNG = Data([1, 2, 3])
        XCTAssertTrue(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 1, cards: [card])))
        XCTAssertEqual(try store.read().cards.first?.badgePNG, card.badgePNG)
        card.badgePNG = Data(repeating: 0, count: 64 * 1024 + 1)
        XCTAssertThrowsError(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 2, cards: [card])))
        XCTAssertEqual(try store.read().cards.first?.badgePNG, Data([1, 2, 3]))
        card.badgePNG = nil
        XCTAssertTrue(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 3, cards: [card])))
        XCTAssertNil(try store.read().cards.first?.badgePNG)
    }

    func testProductionStoreIsIsolatedAndOwnedConnectionRejectsRemoteOrigins() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = WidgetStore(directory: directory, environment: "production")
        XCTAssertTrue(try store.write(WidgetCatalog(version: 1, environment: "production", generatedAt: 1, cards: [])))
        XCTAssertThrowsError(try WidgetStore(directory: directory, environment: "development").read())
        for backend in ["https://example.com", "http://192.168.1.2:2333", "http://user:secret@localhost", "http://localhost/api", "http://localhost?token=secret"] {
            XCTAssertThrowsError(try DaemonClient(backend: backend, token: "session"))
        }
        XCTAssertNoThrow(try DaemonClient(backend: "http://127.0.0.1:2333", token: "session"))
        XCTAssertThrowsError(try DaemonClient(backend: "http://127.0.0.1:2333", token: ""))
    }

    func testLatePublisherCannotReplaceANewerCatalog() throws {
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: directory) }
        let store = WidgetStore(directory: directory, environment: "development")
        let sample = LiveCardSnapshot.sample()
        XCTAssertTrue(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 20, cards: [sample])))
        XCTAssertFalse(try store.write(WidgetCatalog(version: 1, environment: "development", generatedAt: 10, cards: [])))
        XCTAssertEqual(try store.read().cards.map(\.id), ["sample"])
    }
}
