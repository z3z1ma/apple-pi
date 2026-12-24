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
      Pattern.compile("applepi://pair\\?origin=([A-Za-z0-9.%-]+)&(code|key)=([a-zA-Z0-9_-]{43})");
  private static final Pattern ADDRESS =
      Pattern.compile("(?:https://)?([a-z0-9.-]+|\\[[a-f0-9:.]+\\])(?::([1-9][0-9]{0,4}))?/?");
  private static final Pattern WORKSPACE =
      Pattern.compile(
          "/(?:observations/[0-9]+|(?:nucleus|task|agent|t|terminal|browser|view|decisions|supervisor|network|tasks|files|floor|changes|timeline|catch-up)(?:/[^?#]*)?)?(?:\\?[^#]*)?");

  final String origin, credential, route, pin;
  final NetworkHint hint;

  Host(String origin, String credential, String route) {
    this(origin, credential, route, null);
  }

  Host(String origin, String credential, String route, String pin) {
    this(origin, credential, route, pin, NetworkHint.NONE);
  }

  private Host(String origin, String credential, String route, String pin, NetworkHint hint) {
    if (pin != null) privateEndpoint(origin);
    this.pin = pin == null ? null : secret(pin);
    this.origin = checkOrigin(origin);
    this.credential = secret(credential);
    this.route = route(origin, origin + route);
    this.hint = hint;
  }

  Host withHint(NetworkHint hint) {
    return new Host(origin, credential, route, pin, hint);
  }

  Host withRoute(String route) {
    return new Host(origin, credential, route, pin, hint);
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

  // No DNS lookup: only canonical RFC1918, carrier-grade NAT and IPv6 ULA literals.
  static HttpUrl privateEndpoint(String origin) {
    HttpUrl endpoint = HttpUrl.get(checkOrigin(origin));
    String ip = endpoint.host();
    if (ip.startsWith("fc") || ip.startsWith("fd")) {
      if (ip.indexOf(':') == 4) return endpoint;
    }
    if (ip.matches("[0-9.]+")) {
      String[] parts = ip.split("\\."); // checkOrigin already validated all four octets.
      int first = Integer.parseInt(parts[0]), second = Integer.parseInt(parts[1]);
      if (first == 10
          || (first == 192 && second == 168)
          || (first == 172 && second >= 16 && second <= 31)
          || (first == 100 && second >= 64 && second <= 127)) return endpoint;
    }
    throw new IllegalArgumentException();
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
    boolean pinned = compact.length() == 24;
    if ((!pinned && compact.length() != 20) || !compact.matches("[0-9a-tA-Tv-zV-Z]+"))
      throw new IllegalArgumentException();
    String normalized =
        compact.toUpperCase(Locale.ROOT).replace('O', '0').replace('I', '1').replace('L', '1');
    return new Invite(
        checkOrigin(url),
        digest((pinned ? "apple-pi/pair/v2:" : "apple-pi/pair/v1:") + normalized),
        pinned);
  }

  static final class Invite {
    final String origin, code;
    final boolean pinned;

    private Invite(String origin, String code, boolean pinned) {
      if (pinned) privateEndpoint(origin);
      this.pinned = pinned;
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
      pinned = m.group(2).equals("key");
      if (pinned) privateEndpoint(origin);
      code = m.group(3);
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
        .put("hint", hint.name())
        .put("pin", pin);
  }

  static Host decode(JSONObject item) throws JSONException {
    return new Host(
        item.getString("origin"),
        item.getString("credential"),
        item.getString("route"),
        item.has("pin") ? item.getString("pin") : null,
        NetworkHint.parse(item.optString("hint")));
  }
}
