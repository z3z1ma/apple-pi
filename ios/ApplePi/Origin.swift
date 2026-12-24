import Foundation

// Only accept canonical HTTPS origins, never arbitrary URLs supplied by a QR.
struct Origin {
    let text: String
    let url: URL

    init?(_ text: String) {
        guard text.count <= 512,
              let url = URL(string: text, encodingInvalidCharacters: false),
              let host = url.host, url.scheme == "https",
              text == "https://" + host + (url.port.map { ":\($0)" } ?? ""),
              (1...65535).contains(url.port ?? 443), url.port != 443,
              host.count <= 253 else { return nil }
        let parts = host.components(separatedBy: ".")
        guard parts.allSatisfy({ $0.wholeMatch(of: #/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?/#) != nil }) else { return nil }
        // WebKit and native DNS must agree on numeric addresses.
        if parts.last?.wholeMatch(of: #/(?:[0-9]+|0x[0-9a-f]*)/#) != nil {
            guard parts.count == 4, parts.allSatisfy({ UInt8($0).map(String.init) == $0 }) else { return nil }
        }
        self.text = text
        self.url = url
    }

    func owns(_ candidate: URL?) -> Bool {
        guard let candidate else { return false }
        return candidate.scheme == "https" && candidate.host == url.host && candidate.port == url.port
            && candidate.user == nil && candidate.password == nil && candidate.absoluteString.hasPrefix(text + "/")
    }

    // Restore only a workspace route, never a fragment, API or network frame.
    func route(_ candidate: URL?) -> String {
        guard owns(candidate), let candidate, candidate.absoluteString.count <= 16384,
              let parts = URLComponents(url: candidate, resolvingAgainstBaseURL: false),
              parts.queryItems?.contains(where: { $0.name == "network" }) != true,
              parts.percentEncodedPath.wholeMatch(of: #/\/(?:observations/[0-9]+|(?:nucleus|task|agent|t|terminal|browser|view|decisions|supervisor|network|tasks|files|changes|timeline|catch-up)(?:/.*)?)?/#) != nil,
              !parts.path.contains("\\"), !parts.path.split(separator: "/").contains("..") else { return "/" }
        return parts.percentEncodedPath + (parts.percentEncodedQuery.map { "?" + $0 } ?? "")
    }
}

struct Invite {
    let origin: Origin
    let code: String

    init?(_ input: String) {
        guard input.utf8.count <= 2048,
              let match = input.trimmingCharacters(in: .whitespacesAndNewlines)
                .wholeMatch(of: #/applepi://pair\?origin=([A-Za-z0-9.%-]+)&code=([A-Za-z0-9_-]{43})/#),
              let text = match.1.removingPercentEncoding, let origin = Origin(text) else { return nil }
        self.origin = origin
        code = String(match.2)
    }
}
