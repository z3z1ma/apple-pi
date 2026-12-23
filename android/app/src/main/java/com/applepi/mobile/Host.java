package com.applepi.mobile;

import java.net.URLDecoder;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.HttpUrl;
import org.json.JSONException;
import org.json.JSONObject;

/** The origin is both the transport destination and the WebView trust boundary. */
final class Host {
  private static final Pattern INVITE =
      Pattern.compile("applepi://pair\\?origin=([A-Za-z0-9.%-]+)&code=([a-zA-Z0-9_-]{43})");
  private static final Pattern WORKSPACE =
      Pattern.compile(
          "/(?:(?:nucleus|task|agent|t|terminal|browser|view|decisions|supervisor|observations|network|tasks|files|floor|changes|timeline|catch-up)(?:/[^?#]*)?)?(?:\\?[^#]*)?");

  final String origin, credential, route;

  Host(String origin, String credential, String route) {
    this.origin = checkOrigin(origin);
    this.credential = secret(credential);
    this.route = route(origin, origin + route);
  }

  static String secret(String value) {
    if (!value.matches("[A-Za-z0-9_-]{43}")) throw new IllegalArgumentException();
    return value;
  }

  private static String checkOrigin(String origin) {
    HttpUrl url = HttpUrl.get(origin);
    if (!url.isHttps()
        || !url.toString().equals(origin + "/")
        || !url.encodedPath().equals("/")
        || url.query() != null
        || url.fragment() != null
        || origin.contains("@")
        || !url.host().matches("[a-z0-9.:-]+")
        || url.host().endsWith(".")) throw new IllegalArgumentException();
    // Reject noncanonical numeric addresses, which Chromium and a native resolver may interpret
    // differently.
    if (url.host().matches("(?:.*\\.)?(?:[0-9]+|0x[0-9a-f]+)")) {
      String[] parts = url.host().split("\\.");
      if (parts.length != 4) throw new IllegalArgumentException();
      for (String part : parts) {
        if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255)
          throw new IllegalArgumentException();
      }
    }
    return origin;
  }

  static final class Invite {
    final String origin, code;

    Invite(String text) {
      if (text == null || text.length() > 2048) throw new IllegalArgumentException();
      Matcher m = INVITE.matcher(text.trim());
      if (!m.matches()) throw new IllegalArgumentException();
      try {
        origin = checkOrigin(URLDecoder.decode(m.group(1), "UTF-8"));
      } catch (java.io.UnsupportedEncodingException impossible) {
        throw new AssertionError(impossible);
      }
      code = m.group(2);
    }
  }

  boolean owns(String url) {
    return url != null && url.startsWith(origin + "/");
  }

  // Never restore fragments, API paths, or nested network frames as launch documents.
  static String route(String origin, String url) {
    if (url == null || !url.startsWith(origin + "/") || url.length() > 16384) return "/";
    String path = url.substring(origin.length()).split("#", 2)[0];
    if (!WORKSPACE.matcher(path).matches() || path.contains("\\")) return "/";
    HttpUrl parsed = HttpUrl.parse(origin + path);
    if (parsed == null
        || !parsed.toString().equals(origin + path)
        || parsed.queryParameterNames().contains("network")) return "/";
    return path;
  }

  JSONObject encode() throws JSONException {
    return new JSONObject().put("origin", origin).put("credential", credential).put("route", route);
  }

  static Host decode(JSONObject item) throws JSONException {
    return new Host(
        item.getString("origin"), item.getString("credential"), item.getString("route"));
  }
}
