import Foundation
import Security

enum Failure: Error {
    case keychain, invalid, denied, unreachable
}

struct Host: Identifiable {
    var id: String { origin.text }
    var route = "/"
    let origin: Origin
    let credential: String

    init(_ origin: Origin, _ secret: String) throws {
        guard secret.wholeMatch(of: #/[A-Za-z0-9_-]{43}/#) != nil else { throw Failure.invalid }
        self.origin = origin
        credential = secret
    }
}

enum Vault {
    private static var query: [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "ApplePi", kSecAttrAccount: "host"]
    }

    static func read() throws -> [Host] {
        var query = Self.query
        query[kSecReturnData] = true
        var result: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        if status == errSecItemNotFound { return [] }
        guard status == errSecSuccess, let data = result as? Data,
              let records = try? JSONDecoder().decode([[String]].self, from: data) else { throw Failure.keychain }
        return try records.map { fields in
            guard fields.count == 3, let origin = Origin(fields[0]),
                  var host = try? Host(origin, fields[1]) else { throw Failure.keychain }
            host.route = origin.route(URL(string: origin.text + fields[2]))
            return host
        }
    }

    static func save(_ hosts: [Host]) throws {
        let data = try JSONEncoder().encode(hosts.map { [$0.id, $0.credential, $0.route] })
        var status = SecItemUpdate(query as CFDictionary, [kSecValueData: data] as CFDictionary)
        if status == errSecItemNotFound {
            var item = query
            item[kSecAttrAccessible] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
            item[kSecValueData] = data
            status = SecItemAdd(item as CFDictionary, nil)
        }
        guard status == errSecSuccess else { throw Failure.keychain }
    }
}

struct Pending: Decodable {
    let id: UUID
    let match: String
    let claim: String
    let expiresAt: Double
}

struct Approval: Decodable {
    let status: String
    let id: UUID?
    let credential: String?
}

struct Launch: Decodable { let code: String }
struct Forgotten: Decodable { let ok: Bool }

private final class NoRedirect: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

// Native credentials stay out of WebKit. No shared cookies, caches or redirects.
private let transport: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.urlCredentialStorage = nil
    config.urlCache = nil
    config.timeoutIntervalForResource = 15
    return URLSession(configuration: config, delegate: NoRedirect(), delegateQueue: nil)
}()

extension Origin {
    func post<T: Decodable>(_ endpoint: String, _ body: [String: String]) async throws -> T {
        var request = URLRequest(url: url.appending(path: "api/devices/\(endpoint)"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try JSONEncoder().encode(body)
        let (bytes, response) = try await transport.bytes(for: request)
        defer { bytes.task.cancel() }
        guard let http = response as? HTTPURLResponse else { throw Failure.invalid }
        if http.statusCode == 401 { throw Failure.denied }
        guard http.statusCode == 200 else { throw Failure.unreachable }
        var data = Data()
        for try await byte in bytes {
            guard data.count < 8192 else { throw Failure.invalid }
            data.append(byte)
        }
        return try JSONDecoder().decode(T.self, from: data)
    }
}
