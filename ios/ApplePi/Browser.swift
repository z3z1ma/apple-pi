import SwiftUI
import WebKit

struct Browser: UIViewControllerRepresentable {
    let session: Session
    let workspace: Workspace

    func makeUIViewController(context: Context) -> Controller {
        Controller(session, workspace)
    }

    func updateUIViewController(_ controller: Controller, context: Context) {}

    static func dismantleUIViewController(_ controller: Controller, coordinator: ()) {
        controller.close()
    }

    @MainActor final class Controller: UIViewController, WKNavigationDelegate, WKScriptMessageHandler, WKUIDelegate, WKDownloadDelegate {
        private let session: Session
        private let workspace: Workspace
        private var origin: Origin { workspace.origin }
        private var current: Bool { session.workspace?.id == workspace.id }
        private var web: WKWebView!
        private var location: NSKeyValueObservation?
        private var download: WKDownload?
        private var directory: URL?
        private var destination: URL?

        init(_ session: Session, _ workspace: Workspace) {
            self.session = session
            self.workspace = workspace
            super.init(nibName: nil, bundle: nil)
        }

        required init?(coder: NSCoder) { nil }

        override func loadView() {
            let config = WKWebViewConfiguration()
            config.websiteDataStore = .nonPersistent()
            config.userContentController.add(self, name: "ApplePiMobile")
            let source = "window.ApplePiMobile = window.webkit.messageHandlers.ApplePiMobile;"
            config.userContentController.addUserScript(WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
            web = WKWebView(frame: .zero, configuration: config)
            web.allowsLinkPreview = false
            web.navigationDelegate = self
            web.uiDelegate = self
            web.scrollView.contentInsetAdjustmentBehavior = .never
            view = web
            location = web.observe(\.url) { [weak self] _, _ in
                Task { @MainActor in
                    guard let self, self.current else { return }
                    self.session.remember(self.web.url)
                }
            }
            web.load(URLRequest(url: workspace.launchURL))
        }

        func close() {
            location = nil
            web?.configuration.userContentController.removeScriptMessageHandler(forName: "ApplePiMobile")
            web?.stopLoading()
            download?.cancel(nil)
            cleanUp()
        }

        private func trusted(_ frame: WKFrameInfo) -> Bool {
            let source = frame.securityOrigin
            return source.protocol == "https" && source.host == origin.url.host &&
                (source.port == 0 ? 443 : source.port) == (origin.url.port ?? 443)
        }

        func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
            guard current, message.frameInfo.isMainFrame, trusted(message.frameInfo), origin.owns(web.url) else { return }
            switch message.body as? String {
            case "ready": session.connected(); session.remember(web.url)
            case "reconnect": session.recover()
            case "hosts": session.confirmLeave = true
            default: break
            }
        }

        func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                     decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard current, let url = action.request.url else { return decisionHandler(.cancel) }
            if action.shouldPerformDownload, session.ready, trusted(action.sourceFrame), download == nil,
               url.absoluteString.hasPrefix("blob:" + origin.text + "/") {
                return decisionHandler(.download)
            }
            guard let target = action.targetFrame, !action.shouldPerformDownload else { return decisionHandler(.cancel) }
            let localFrame = !target.isMainFrame && ["about", "data", "blob"].contains(url.scheme)
            decisionHandler(origin.owns(url) || localFrame ? .allow : .cancel)
        }

        func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                     decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
            let resource = response.response
            let localFrame = !response.isForMainFrame && ["about", "data", "blob"].contains(resource.url?.scheme)
            guard current, origin.owns(resource.url) || localFrame else { return decisionHandler(.cancel) }
            if response.isForMainFrame, let http = resource as? HTTPURLResponse, http.statusCode >= 400 {
                decisionHandler(.cancel)
                session.home("The workspace returned HTTP \(http.statusCode). Check the host and retry.")
                return
            }
            decisionHandler(.allow)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            if current && (error as NSError).code != NSURLErrorCancelled {
                session.home("Can’t open the workspace. Check the private network and the host’s HTTPS certificate.")
            }
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            self.webView(webView, didFailProvisionalNavigation: navigation, withError: error)
        }

        func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
            if current { session.recover() }
        }

        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                     initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                     decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(.deny)
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            guard current, trusted(frame), presentedViewController == nil else { return completionHandler() }
            let alert = UIAlertController(title: origin.text, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler() })
            present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                     initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            guard current, trusted(frame), presentedViewController == nil else { return completionHandler(false) }
            let alert = UIAlertController(title: origin.text, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "Confirm", style: .default) { _ in completionHandler(true) })
            present(alert, animated: true)
        }

        // Attachment downloads originate from same-origin blobs, not arbitrary network requests.
        func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
            guard current, self.download == nil else { download.cancel(nil); return }
            self.download = download
            download.delegate = self
        }

        func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename name: String,
                      completionHandler: @escaping (URL?) -> Void) {
            let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
            guard current, !name.isEmpty, name != ".", name != "..", !name.contains("/"), !name.contains("\\"),
                  response.expectedContentLength >= 0, response.expectedContentLength <= 10 * 1024 * 1024,
                  (try? FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)) != nil else {
                completionHandler(nil)
                cleanUp()
                return
            }
            self.directory = directory
            destination = directory.appending(component: name)
            completionHandler(destination)
        }

        func downloadDidFinish(_ download: WKDownload) {
            guard current, let destination, presentedViewController == nil else { cleanUp(); return }
            let share = UIActivityViewController(activityItems: [destination], applicationActivities: nil)
            share.popoverPresentationController?.sourceView = web
            share.completionWithItemsHandler = { [weak self] _, _, _, _ in self?.cleanUp() }
            present(share, animated: true)
        }

        func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) { cleanUp() }

        private func cleanUp() {
            if let directory { try? FileManager.default.removeItem(at: directory) }
            directory = nil
            destination = nil
            download = nil
        }
    }
}
