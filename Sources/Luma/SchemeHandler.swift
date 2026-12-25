import WebKit

/// luma://app/… serves the bundled interface. luma://app/__net performs an http(s) GET
/// natively (address in the x-luma-url header), so providers need no CORS headers.
final class SchemeHandler: NSObject, WKURLSchemeHandler, URLSessionDataDelegate {
    private let root = Bundle.main.resourceURL!.appendingPathComponent("ui", isDirectory: true).standardizedFileURL
    private let types = [
        "html": "text/html", "js": "text/javascript", "css": "text/css",
        "svg": "image/svg+xml", "woff2": "font/woff2", "png": "image/png",
    ]

    // All state below is touched on the main queue only (WebKit and the session delegate both use it).
    private var running: [Int: WKURLSchemeTask] = [:]
    private var byTask: [ObjectIdentifier: URLSessionDataTask] = [:]
    private var answered: Set<Int> = []
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        // The page decides when to give up (180 s for a list); panels can take minutes to start answering.
        config.timeoutIntervalForRequest = 185
        config.httpMaximumConnectionsPerHost = 4
        // Many IPTV panels answer 403 to clients that do not identify as a browser.
        config.httpAdditionalHeaders = ["User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15"]
        return URLSession(configuration: config, delegate: self, delegateQueue: .main)
    }()

    func webView(_: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, url.host == "app" else {
            return task.didFailWithError(URLError(.badURL))
        }
        if url.path == "/__net" {
            guard let text = task.request.value(forHTTPHeaderField: "x-luma-url"),
                  let target = URL(string: text),
                  ["http", "https"].contains(target.scheme?.lowercased()), target.host != nil else {
                return task.didFailWithError(URLError(.badURL))
            }
            var request = URLRequest(url: target)
            request.httpMethod = "GET"
            if let range = task.request.value(forHTTPHeaderField: "range") { request.setValue(range, forHTTPHeaderField: "Range") }
            let job = session.dataTask(with: request)
            running[job.taskIdentifier] = task
            byTask[ObjectIdentifier(task)] = job
            job.resume()
            return
        }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"),
              let type = types[file.pathExtension],
              let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        task.didReceive(URLResponse(url: url, mimeType: type, expectedContentLength: data.count, textEncodingName: "utf-8"))
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_: WKWebView, stop task: WKURLSchemeTask) {
        guard let job = byTask.removeValue(forKey: ObjectIdentifier(task)) else { return }
        running[job.taskIdentifier] = nil
        answered.remove(job.taskIdentifier)
        job.cancel()
    }

    func urlSession(_: URLSession, dataTask job: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        guard let task = running[job.taskIdentifier], let url = task.request.url else { return completionHandler(.cancel) }
        let http = response as? HTTPURLResponse
        var headers = ["Cache-Control": "no-store"]
        for name in ["Content-Type", "Server"] {
            headers[name] = http?.value(forHTTPHeaderField: name)
        }
        // Only without compression: URLSession hands over decoded bytes.
        if let http, http.value(forHTTPHeaderField: "Content-Encoding") == nil, http.expectedContentLength > 0 {
            headers["X-Luma-Length"] = String(http.expectedContentLength)
        }
        answered.insert(job.taskIdentifier)
        task.didReceive(HTTPURLResponse(url: url, statusCode: http?.statusCode ?? 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        completionHandler(.allow)
    }

    /// Passwords and keys in the requested address stay with the server they were meant for.
    func urlSession(_: URLSession, task job: URLSessionTask, willPerformHTTPRedirection _: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        guard let from = job.originalRequest?.url, let to = request.url, !RedirectPolicy.allows(from: from, to: to) else {
            return completionHandler(request)
        }
        if let task = running.removeValue(forKey: job.taskIdentifier) {
            byTask[ObjectIdentifier(task)] = nil
            if let url = task.request.url,
               let response = HTTPURLResponse(url: url, statusCode: 599, httpVersion: "HTTP/1.1", headerFields: ["X-Luma-Error": "-9901", "Cache-Control": "no-store"]) {
                task.didReceive(response)
                task.didFinish()
            }
        }
        completionHandler(nil)
        job.cancel()
    }

    func urlSession(_: URLSession, dataTask job: URLSessionDataTask, didReceive data: Data) {
        running[job.taskIdentifier]?.didReceive(data)
    }

    func urlSession(_: URLSession, task job: URLSessionTask, didCompleteWithError error: Error?) {
        guard let task = running.removeValue(forKey: job.taskIdentifier) else { return }
        byTask[ObjectIdentifier(task)] = nil
        let hadResponse = answered.remove(job.taskIdentifier) != nil
        guard let error else { return task.didFinish() }
        // The underlying error carries the address; only its numeric code goes on.
        let code = (error as NSError).code
        if !hadResponse, let url = task.request.url,
           let response = HTTPURLResponse(url: url, statusCode: 599, httpVersion: "HTTP/1.1", headerFields: ["X-Luma-Error": String(code), "Cache-Control": "no-store"]) {
            task.didReceive(response)
            task.didFinish()
        } else {
            task.didFailWithError(URLError(URLError.Code(rawValue: code)))
        }
    }
}
