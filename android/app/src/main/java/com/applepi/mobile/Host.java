package com.applepi.mobile;

import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Base64;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import okhttp3.HttpUrl;
import org.json.JSONException;
import org.json.JSONObject;

/** The origin is both the transport destination and the WebView trust boundary. */
final class Host {
  private static final Pattern INVITE =
      Pattern.compile("applepi://pair\\?origin=([A-Za-z0-9.%-]+)&code=([a-zA-Z0-9_-]{43})");
  private static final Pattern ADDRESS =
      Pattern.compile("(?:https://)?([a-z0-9.-]+|\\[[a-f0-9:.]+\\])(?::([1-9][0-9]{0,4}))?/?");
  private static final Pattern WORKSPACE =
      Pattern.compile(
          "/(?:(?:nucleus|task|agent|t|terminal|browser|view|decisions|supervisor|observations|network|tasks|files|floor|changes|timeline|catch-up)(?:/[^?#]*)?)?(?:\\?[^#]*)?");

  final String origin, credential, route;
  final NetworkHint hint;

  Host(String origin, String credential, String route) {
    this(origin, credential, route, NetworkHint.NONE);
  }

  private Host(String origin, String credential, String route, NetworkHint hint) {
    this.origin = checkOrigin(origin);
    this.credential = secret(credential);
    this.route = route(origin, origin + route);
    this.hint = hint;
  }

  Host withHint(NetworkHint hint) {
    return new Host(origin, credential, route, hint);
  }

  Host withRoute(String route) {
    return new Host(origin, credential, route, hint);
  }

  String launchUrl(String code) {
    return origin + route + "#code=" + secret(code);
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
    if (url.host().matches("(?:.*\\.)?(?:[0-9]+|0x[0-9a-f]*)")) {
      String[] parts = url.host().split("\\.");
      if (parts.length != 4) throw new IllegalArgumentException();
      for (String part : parts) {
        if (!part.matches("0|[1-9][0-9]{0,2}") || Integer.parseInt(part) > 255)
          throw new IllegalArgumentException();
      }
    }
    return origin;
  }

  static String digest(String value) {
    try {
      byte[] bytes =
          MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
      return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    } catch (NoSuchAlgorithmException impossible) {
      throw new AssertionError(impossible);
    }
  }

  // The terminal code is a human-readable representation of a single-use invite, not
  // a device credential. Use the same peer review, comparison and approval as a QR scan.
  static Invite inviteFromCode(String origin, String code) {
    if (origin == null || origin.length() > 2048 || code == null || code.length() > 128)
      throw new IllegalArgumentException();
    Matcher address = ADDRESS.matcher(origin.trim().toLowerCase(Locale.ROOT));
    if (!address.matches()) throw new IllegalArgumentException();
    String port = address.group(2);
    String url =
        "https://" + address.group(1) + (port == null || port.equals("443") ? "" : ":" + port);
    // Ignore hyphens and ASCII whitespace; accept O/I/L aliases but not U.
    String compact = code.replaceAll("[- \\t-\\r]", "");
    if (!compact.matches("[0-9a-tA-Tv-zV-Z]{20}")) throw new IllegalArgumentException();
    String normalized =
        compact.toUpperCase(Locale.ROOT).replace('O', '0').replace('I', '1').replace('L', '1');
    return new Invite(checkOrigin(url), digest("apple-pi/pair/v1:" + normalized));
  }

  static final class Invite {
    final String origin, code;

    private Invite(String origin, String code) {
      this.origin = origin;
      this.code = code;
    }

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
    return new JSONObject()
        .put("origin", origin)
        .put("credential", credential)
        .put("route", route)
        .put("hint", hint.name());
  }

  static Host decode(JSONObject item) throws JSONException {
    return new Host(
        item.getString("origin"),
        item.getString("credential"),
        item.getString("route"),
        NetworkHint.parse(item.optString("hint")));
  }
}
