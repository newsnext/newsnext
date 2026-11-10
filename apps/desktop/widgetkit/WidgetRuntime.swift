import Foundation

// Both the host and extension receive these identities from the same build.
enum WidgetRuntime {
    static let environment = requiredString("NewsNextWidgetEnvironment")
    static let kind = requiredString("NewsNextWidgetKind")
    static let appGroup = requiredString("NewsNextWidgetAppGroup")

    private static func requiredString(_ key: String) -> String {
        guard let value = Bundle.main.object(forInfoDictionaryKey: key) as? String, !value.isEmpty else {
            preconditionFailure("Missing packaged WidgetKit identity: \(key)")
        }
        return value
    }
}
