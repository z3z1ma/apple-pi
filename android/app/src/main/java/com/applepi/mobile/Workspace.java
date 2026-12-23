package com.applepi.mobile;

import android.annotation.SuppressLint;
import android.net.Uri;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebBackForwardList;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import androidx.webkit.WebMessageCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import java.io.ByteArrayInputStream;
import java.util.Collections;

/**
 * One WebView per launch. No native credential, arbitrary method bridge, or persistent page state.
 */
final class Workspace extends WebViewClient {
  private final MainActivity activity;
  final Host host;
  final WebView view;
  private final String origin;
  private volatile boolean closed;
  private boolean ready, crashed;
  private String route;

  @SuppressLint("SetJavaScriptEnabled")
  Workspace(MainActivity activity, Host host, WorkspaceRelay relay) {
    this.activity = activity;
    this.host = host;
    origin = relay == null ? host.origin : relay.start();
    route = host.route;
    view = new WebView(activity);
    if (relay != null) {
      // A random loopback port can recur. Never share browser storage or service workers
      // across pairings, even if the process was killed without closing the old workspace.
      WebViewCompat.setProfile(view, AlertTap.id(host));
      WebViewCompat.getProfile(view).getCookieManager().setAcceptCookie(false);
      WebViewCompat.addDocumentStartJavaScript(
          view,
          "window.applePiPrivateOrigin=" + org.json.JSONObject.quote(host.origin) + ";",
          Collections.singleton(origin));
    } else CookieManager.getInstance().setAcceptCookie(false);
    view.setBackgroundColor(0xff0b0b0b);
    view.setSaveEnabled(false);
    view.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO_EXCLUDE_DESCENDANTS);
    WebSettings settings = view.getSettings();
    settings.setAllowFileAccess(false);
    settings.setAllowContentAccess(false);
    settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    settings.setGeolocationEnabled(false);
    settings.setDomStorageEnabled(true);
    settings.setJavaScriptEnabled(true);
    settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
    view.setWebViewClient(this);
    view.setWebChromeClient(
        new WebChromeClient() {
          @Override
          public boolean onShowFileChooser(
              WebView browser, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (!closed && ready && owns(browser.getUrl())) activity.pickFiles(callback, params);
            else callback.onReceiveValue(null);
            return true;
          }
        });
    WebViewCompat.addWebMessageListener(
        view,
        "ApplePiMobile",
        Collections.singleton(origin),
        (browser, message, source, mainFrame, reply) -> {
          if (closed
              || !mainFrame
              || !origin.equals(source.toString())
              || message.getType() != WebMessageCompat.TYPE_STRING) return;
          if ("ready".equals(message.getData())) {
            ready = true;
            remember(browser.getUrl());
            activity.connected();
          } else if ("hosts".equals(message.getData())) {
            activity.confirmLeave();
          } else if ("reconnect".equals(message.getData())) {
            activity.reconnect();
          }
        });
    WebViewCompat.addWebMessageListener(
        view,
        "ApplePiAlerts",
        Collections.singleton(origin),
        (browser, message, source, mainFrame, reply) -> {
          if (!closed
              && ready
              && mainFrame
              && origin.equals(source.toString())
              && message.getType() == WebMessageCompat.TYPE_STRING
              && "settings".equals(message.getData())) activity.alerts();
        });
    WebViewCompat.addWebMessageListener(
        view,
        "ApplePiSave",
        Collections.singleton(origin),
        (browser, message, source, mainFrame, reply) -> {
          if (closed || !ready || !mainFrame || !origin.equals(source.toString())) return;
          if (WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_ARRAY_BUFFER)
              && message.getType() == WebMessageCompat.TYPE_ARRAY_BUFFER)
            activity.saveFile(message.getArrayBuffer());
          else activity.note("Update Android System WebView to save attachments");
        });
  }

  static boolean supported(Host host) {
    return WebView.getCurrentWebViewPackage() != null
        && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
        && (host.pin == null
            || (WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)
                && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)));
  }

  private boolean owns(String url) {
    return url != null && url.startsWith(origin + "/");
  }

  void load(String code) {
    view.loadUrl(origin + route + "#code=" + Host.secret(code));
    view.postDelayed(
        () -> {
          if (!closed && !ready) activity.unreachable();
        },
        35000);
  }

  boolean showNeeds() {
    if (!ready || !owns(view.getUrl())) return false;
    view.evaluateJavascript(
        "window.applePiNeeds?.() === true",
        result -> {
          if (!closed && !"true".equals(result)) activity.note("Open Needs you in this workspace");
        });
    return true;
  }

  private void remember(String url) {
    if (ready && owns(url)) route = Host.route(origin, url);
  }

  Host current() {
    return host.withRoute(route);
  }

  @Override
  public void doUpdateVisitedHistory(WebView browser, String url, boolean reload) {
    remember(url);
  }

  @Override
  public boolean shouldOverrideUrlLoading(WebView browser, WebResourceRequest request) {
    String url = request.getUrl().toString();
    if (owns(url)) return false;
    if (!request.isForMainFrame())
      return !url.startsWith("about:") && !url.startsWith("blob:") && !url.startsWith("data:");
    if (!closed
        && request.hasGesture()
        && !request.isRedirect()
        && "https".equals(request.getUrl().getScheme())) activity.external(request.getUrl());
    return true;
  }

  // shouldOverrideUrlLoading is not called for all requests, notably form POSTs.
  @Override
  public WebResourceResponse shouldInterceptRequest(WebView browser, WebResourceRequest request) {
    String url = request.getUrl().toString();
    boolean restricted =
        request.isForMainFrame() || (host.pin != null && !url.startsWith("data:image/"));
    if (closed || (restricted && !owns(url)))
      return new WebResourceResponse("text/plain", "UTF-8", new ByteArrayInputStream(new byte[0]));
    return null;
  }

  @Override
  public void onReceivedError(WebView browser, WebResourceRequest request, WebResourceError error) {
    if (closed || !request.isForMainFrame()) return;
    if (error.getErrorCode() == ERROR_FAILED_SSL_HANDSHAKE)
      activity.webError("The secure connection failed. Check the host’s HTTPS certificate.");
    else activity.unreachable();
  }

  @Override
  public void onReceivedHttpError(
      WebView browser, WebResourceRequest request, WebResourceResponse response) {
    if (!closed && request.isForMainFrame())
      activity.webError("The workspace returned HTTP " + response.getStatusCode() + ".");
  }

  @Override
  public boolean onRenderProcessGone(WebView browser, RenderProcessGoneDetail detail) {
    crashed = true;
    if (!closed) activity.webError("Android closed the workspace renderer. Reopen to continue.");
    return true;
  }

  void back() {
    if (!ready) {
      activity.home();
      return;
    }
    view.evaluateJavascript(
        "window.applePiBack?.() === true",
        result -> {
          if (closed || "true".equals(result)) return;
          WebBackForwardList list = view.copyBackForwardList();
          for (int i = list.getCurrentIndex() - 1; i >= 0; i--) {
            String url = list.getItemAtIndex(i).getUrl();
            if (owns(url) && url.indexOf('#') < 0) {
              view.goBackOrForward(i - list.getCurrentIndex());
              return;
            }
          }
          activity.confirmLeave();
        });
  }

  void close() {
    closed = true;
    if (!crashed) view.stopLoading();
    if (view.getParent() instanceof ViewGroup parent) parent.removeView(view);
    view.destroy();
  }
}
