import Foundation

// Reuse the shell's owned HTTP session. Credentials remain in host memory;
// the extension reads only the bounded presentation catalog.
struct DaemonClient: Sendable {
    let origin: URL
    let token: String?
    private let connection: DaemonSession

    init(backend: String, token: String? = nil) throws {
        guard let url = URL(string: backend), url.scheme == "http",
              ["127.0.0.1", "localhost", "::1", "[::1]"].contains(url.host ?? ""),
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.path.isEmpty || url.path == "/", token?.isEmpty != true else {
            throw WidgetDataError.invalid("Invalid NewsNext connection")
        }
        origin = url
        self.token = token
        connection = DaemonSession()
    }

    func action(_ name: String, input: [String: WidgetJSON] = [:]) async throws -> WidgetJSON {
        try await rpc("app.action", params: ["name": .string(name), "input": .object(input)])
    }

    func rpc(_ method: String, params: [String: WidgetJSON] = [:]) async throws -> WidgetJSON {
        let data = try await data(path: "api/rpc", body: .object([
            "method": .string(method), "params": .object(params),
        ]))
        let response = try JSONDecoder().decode(WidgetJSON.self, from: data)
        if let error = response["error"], error != .null {
            throw WidgetDataError.invalid(error["message"]?.string ?? "The NewsNext query failed")
        }
        guard let result = response["result"] else { throw WidgetDataError.invalid("Missing NewsNext result") }
        return result
    }

    func data(path: String, body: WidgetJSON) async throws -> Data {
        var request = URLRequest(url: origin.appendingPathComponent(path))
        request.httpMethod = "POST"
        request.httpBody = try JSONEncoder().encode(body)
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("web", forHTTPHeaderField: "X-NewsNext-Client")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        request.timeoutInterval = 15
        let (bytes, response) = try await connection.session.bytes(for: request)
        guard let response = response as? HTTPURLResponse, response.statusCode == 200,
              response.url?.host == origin.host,
              response.expectedContentLength <= 16 * 1024 * 1024 else {
            throw WidgetDataError.invalid("The NewsNext query failed")
        }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 16 * 1024 * 1024 else { throw WidgetDataError.invalid("Oversized NewsNext response") }
            data.append(byte)
        }
        try Task.checkCancellation()
        return data
    }
}

// Copies of the client share one ephemeral connection pool. Its lifetime is
// bounded by the publisher/owned desktop session, including reconnect and Quit.
private final class DaemonSession: Sendable {
    let session: URLSession

    init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpCookieStorage = nil
        configuration.urlCache = nil
        session = URLSession(configuration: configuration)
    }

    deinit { session.invalidateAndCancel() }
}
