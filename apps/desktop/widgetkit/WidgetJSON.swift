import Foundation

enum WidgetJSON: Codable, Sendable, Equatable {
    case object([String: WidgetJSON]), array([WidgetJSON]), string(String), number(Double), bool(Bool), null

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let value = try? container.decode(Bool.self) { self = .bool(value) }
        else if let value = try? container.decode(Double.self) { self = .number(value) }
        else if let value = try? container.decode(String.self) { self = .string(value) }
        else if let value = try? container.decode([WidgetJSON].self) { self = .array(value) }
        else { self = .object(try container.decode([String: WidgetJSON].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .object(let value): try container.encode(value)
        case .array(let value): try container.encode(value)
        case .string(let value): try container.encode(value)
        case .number(let value): try container.encode(value)
        case .bool(let value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }

    subscript(_ key: String) -> WidgetJSON? {
        guard case .object(let object) = self else { return nil }
        return object[key]
    }
    var array: [WidgetJSON] { if case .array(let value) = self { value } else { [] } }
    var string: String? { if case .string(let value) = self { value } else { nil } }
    var number: Double? { if case .number(let value) = self { value } else { nil } }

    // Same text-only boundary as @newsnext/sdk/models feedText().
    var feedText: String {
        let parts = string.map { [WidgetJSON.string($0)] } ?? array
        return parts.compactMap { $0.string ?? $0["name"]?.string }
            .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
            .filter { !$0.isEmpty }.joined(separator: " · ")
    }
}

enum WidgetDataError: LocalizedError {
    case invalid(String)
    var errorDescription: String? {
        switch self { case .invalid(let message): return message }
    }
}
