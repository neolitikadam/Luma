import WebKit

/// Answers the interface's requests. Only the commands handled in
/// MainWindowController.handle exist; anything else is rejected.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply {
    var handler: ((String, [String: Any]) async throws -> Any?)?

    func userContentController(_: WKUserContentController, didReceive message: WKScriptMessage) async -> (Any?, String?) {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == "luma", origin.host == "app",
              let page = message.webView?.url, page.scheme == "luma", page.host == "app", page.path == "/index.html" else {
            return (nil, "origin")
        }
        guard let body = message.body as? [String: Any], let type = body["type"] as? String, let handler else {
            return (nil, "invalid")
        }
        do {
            return (try await handler(type, body), nil)
        } catch {
            return (nil, "failed")
        }
    }
}
