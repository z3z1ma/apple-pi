package com.applepi.mobile;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Proxy;
import java.net.Socket;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Base64;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.SSLSocketFactory;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;
import okhttp3.HttpUrl;
import okhttp3.OkHttpClient;

/** Direct, private-IP TLS for managed hosts only. Never extends the platform trust store. */
final class PinnedTls implements X509TrustManager {
  private final HttpUrl endpoint;
  private final String expected;
  private String observed;

  private PinnedTls(String origin, String expected) {
    endpoint = Host.privateEndpoint(origin);
    this.expected = expected;
  }

  static String probe(String origin) throws IOException {
    PinnedTls probe = new PinnedTls(origin, null);
    try {
      probe.open().close();
    } catch (IOException aborted) {
      if (probe.observed == null) throw aborted;
      return probe.observed;
    }
    throw new IOException("Unexpected successful probe");
  }

  static SSLSocket connect(Host host) throws IOException {
    if (host.pin == null) throw new IOException("Missing certificate pin");
    return new PinnedTls(host.origin, host.pin).open();
  }

  private SSLSocket open() throws IOException {
    Socket tcp = new Socket(Proxy.NO_PROXY);
    try {
      tcp.connect(new InetSocketAddress(endpoint.host(), endpoint.port()), 10000);
      SSLSocket socket =
          (SSLSocket) factory().createSocket(tcp, endpoint.host(), endpoint.port(), true);
      socket.setSoTimeout(10000);
      socket.startHandshake();
      socket.setSoTimeout(0);
      return socket;
    } catch (IOException | RuntimeException failure) {
      tcp.close();
      throw failure;
    }
  }

  static OkHttpClient client(OkHttpClient base, String origin, String pin) throws IOException {
    if (pin == null) return base;
    PinnedTls tls = new PinnedTls(origin, pin);
    return base.newBuilder()
        .proxy(Proxy.NO_PROXY)
        .followRedirects(false)
        .followSslRedirects(false)
        .sslSocketFactory(tls.factory(), tls)
        .addInterceptor(
            chain -> {
              if (!chain.request().url().toString().startsWith(origin + "/"))
                throw new IOException("Wrong pinned origin");
              return chain.proceed(chain.request());
            })
        .build();
  }

  private SSLSocketFactory factory() throws IOException {
    try {
      SSLContext context = SSLContext.getInstance("TLS");
      context.init(null, new TrustManager[] {this}, null);
      return context.getSocketFactory();
    } catch (GeneralSecurityException failure) {
      throw new IOException(failure);
    }
  }

  @Override
  public void checkServerTrusted(X509Certificate[] chain, String authType)
      throws CertificateException {
    if (chain == null || chain.length != 1) throw new CertificateException("Expected one leaf");
    X509Certificate leaf = chain[0];
    leaf.checkValidity();
    if (!leaf.getIssuerX500Principal().equals(leaf.getSubjectX500Principal()) || !matchesIp(leaf))
      throw new CertificateException("Wrong host certificate");
    String pin;
    try {
      leaf.verify(leaf.getPublicKey());
      pin =
          Base64.getUrlEncoder()
              .withoutPadding()
              .encodeToString(MessageDigest.getInstance("SHA-256").digest(leaf.getEncoded()));
    } catch (GeneralSecurityException failure) {
      throw new CertificateException(failure);
    }
    if (expected == null) {
      // Learn a candidate only. Always abort here, before any application traffic. The
      // invite HMAC exchange on a new pinned connection authenticates this candidate.
      observed = pin;
      throw new CertificateException("Probe complete");
    }
    if (!expected.equals(pin)) throw new CertificateException("Certificate changed");
  }

  private boolean matchesIp(X509Certificate leaf) throws CertificateException {
    var names = leaf.getSubjectAlternativeNames();
    if (names == null) return false;
    for (var name : names) {
      if (Integer.valueOf(7).equals(name.get(0)) && name.get(1) instanceof String ip) {
        // IP SANs may be rendered with expanded IPv6 zeroes. Normalize without DNS.
        HttpUrl url = HttpUrl.parse("https://" + (ip.contains(":") ? "[" + ip + "]" : ip));
        if (url != null && endpoint.host().equals(url.host())) return true;
      }
    }
    return false;
  }

  @Override
  public void checkClientTrusted(X509Certificate[] chain, String authType)
      throws CertificateException {
    throw new CertificateException("No client trust");
  }

  @Override
  public X509Certificate[] getAcceptedIssuers() {
    return new X509Certificate[0];
  }
}
