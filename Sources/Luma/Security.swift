import Foundation

/// Removes addresses and credential values from text that is about to be logged.
func redact(_ text: String) -> String {
    var out = text
    for (pattern, replacement) in [
        (#"[A-Za-z][A-Za-z0-9+.-]*://[^\s"'<>]+"#, "<adres>"),
        (#"(?i)\b(username|user|password|pass|token|api_key|apikey)=[^&\s"']+"#, "$1=***"),
        (#"(?i)\bBearer\s+[^\s"']+"#, "Bearer ***"),
    ] {
        out = out.replacingOccurrences(of: pattern, with: replacement, options: .regularExpression)
    }
    return out
}

/// Decides whether the network proxy may follow a redirect.
enum RedirectPolicy {
    /// The secret parts of an address: passwords and keys, wherever IPTV panels and TMDB put them.
    static func secrets(in url: URL) -> [String] {
        var out: [String] = []
        if let parts = URLComponents(url: url, resolvingAgainstBaseURL: false) {
            let names: Set<String> = ["password", "pass", "token", "api_key", "apikey"]
            out += (parts.queryItems ?? []).filter { names.contains($0.name.lowercased()) }.compactMap(\.value)
            if let p = parts.password { out.append(p) }
        }
        let path = url.pathComponents
        if path.count >= 5, ["live", "movie", "series"].contains(path[1].lowercased()) { out.append(path[3]) }
        return out.filter { !$0.isEmpty }
    }

    private static func port(_ url: URL) -> Int {
        url.port ?? (url.scheme?.lowercased() == "https" ? 443 : 80)
    }

    /// Same scheme, host and port; or the same host moving from plain port 80 to HTTPS on 443.
    static func sameServer(_ from: URL, _ to: URL) -> Bool {
        guard let a = from.host?.lowercased(), a == to.host?.lowercased() else { return false }
        let s = from.scheme?.lowercased(), t = to.scheme?.lowercased()
        if s == t { return port(from) == port(to) }
        return s == "http" && t == "https" && port(from) == 80 && port(to) == 443
    }

    /// A redirect may go anywhere, except that it may not carry the original request's
    /// secrets to another server, another port, or from HTTPS down to HTTP.
    static func allows(from: URL, to: URL) -> Bool {
        if sameServer(from, to) { return true }
        let target = to.absoluteString
        let decoded = target.removingPercentEncoding ?? target
        return !secrets(in: from).contains { target.contains($0) || decoded.contains($0) }
    }
}
