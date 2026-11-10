import Darwin
import Foundation

struct WidgetStore: Sendable {
    static let maximumBytes = 2 * 1024 * 1024
    let directory: URL
    let environment: String
    var catalogURL: URL { directory.appendingPathComponent("livecards.json") }

    static func shared() throws -> WidgetStore {
        guard let directory = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: WidgetRuntime.appGroup) else {
            throw WidgetDataError.invalid("The WidgetKit App Group is unavailable. Build the host and extension with an Apple development identity.")
        }
        return WidgetStore(directory: directory.appendingPathComponent("NewsNext", isDirectory: true), environment: WidgetRuntime.environment)
    }

    func read() throws -> WidgetCatalog {
        let values = try catalogURL.resourceValues(forKeys: [.fileSizeKey, .isRegularFileKey])
        guard values.isRegularFile == true, let count = values.fileSize, count <= Self.maximumBytes else {
            throw WidgetDataError.invalid("Invalid or oversized WidgetKit snapshot")
        }
        let data = try Data(contentsOf: catalogURL)
        guard data.count <= Self.maximumBytes else { throw WidgetDataError.invalid("WidgetKit snapshot is too large") }
        let catalog = try JSONDecoder().decode(WidgetCatalog.self, from: data)
        try validate(catalog)
        return catalog
    }

    @discardableResult func write(_ catalog: WidgetCatalog) throws -> Bool {
        try validate(catalog)
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        let data = try encoder.encode(catalog)
        guard data.count <= Self.maximumBytes else { throw WidgetDataError.invalid("WidgetKit snapshot is too large") }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        let descriptor = open(directory.appendingPathComponent(".publisher.lock").path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        guard descriptor >= 0 else { throw POSIXError(.EIO) }
        defer { close(descriptor) }
        guard flock(descriptor, LOCK_EX) == 0 else { throw POSIXError(.EIO) }
        defer { flock(descriptor, LOCK_UN) }
        if let previous = try? read(), previous.generatedAt > catalog.generatedAt || previous.cards == catalog.cards { return false }
        try Task.checkCancellation()
        try data.write(to: catalogURL, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: catalogURL.path)
        return true
    }

    private func validate(_ catalog: WidgetCatalog) throws {
        guard catalog.version == 1, catalog.environment == environment, catalog.generatedAt.isFinite,
              catalog.generatedAt >= 0, catalog.cards.count <= 256,
              Set(catalog.cards.map(\.id)).count == catalog.cards.count,
              catalog.cards.allSatisfy({ card in
                  !card.id.isEmpty && !card.boardID.isEmpty && card.title.count <= 300 && card.items.count <= 12
                      && (card.iconPNG?.count ?? 0) <= 64 * 1024
                      && (card.badgePNG?.count ?? 0) <= 64 * 1024
                      && card.items.allSatisfy { WidgetProjection.httpURL($0.url.absoluteString) != nil && $0.title.count <= 2000 }
              }) else { throw WidgetDataError.invalid("Unsupported WidgetKit snapshot") }
    }
}
