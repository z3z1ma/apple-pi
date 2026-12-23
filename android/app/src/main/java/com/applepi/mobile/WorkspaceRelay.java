package com.applepi.mobile;

import java.io.Closeable;
import java.io.IOException;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.Semaphore;

/**
 * WebView has no reliable per-origin TLS pin API. Keep its HTTP hop entirely on this phone. One
 * ephemeral listener per launch; every upstream socket verifies the saved leaf before transmitting
 * a byte. This forwards streams, not URLs: no redirects, credentials, parsing, cached responses, or
 * headers injected by the relay. The server still requires a device launch grant and then a bearer
 * on this particular port, even from other local apps.
 */
final class WorkspaceRelay implements Closeable {
  private final Host host;
  private final ExecutorService io = Executors.newCachedThreadPool();
  private final Semaphore slots = new Semaphore(12);
  private final Set<Closeable> sockets = ConcurrentHashMap.newKeySet();
  private volatile boolean closed;
  private ServerSocket listener;

  WorkspaceRelay(Host host) {
    this.host = host;
  }

  private <T extends Closeable> T track(T socket) throws IOException {
    sockets.add(socket);
    if (closed) {
      release(socket);
      throw new IOException("Closed workspace");
    }
    return socket;
  }

  private void release(Closeable socket) {
    if (socket == null || !sockets.remove(socket)) return;
    try {
      socket.close();
    } catch (IOException ignored) {
      // Both directions terminate together.
    }
  }

  int bind() throws IOException {
    listener = track(new ServerSocket(0, 12, InetAddress.getByName("127.0.0.1")));
    return listener.getLocalPort();
  }

  String start() {
    io.execute(this::accept);
    return "http://127.0.0.1:" + listener.getLocalPort();
  }

  private void accept() {
    try {
      while (!closed) {
        Socket local = track(listener.accept());
        if (slots.tryAcquire()) io.execute(() -> connect(local));
        else release(local);
      }
    } catch (IOException | RejectedExecutionException stopped) {
      close();
    }
  }

  private void connect(Socket local) {
    Socket remote = null;
    try {
      local.setTcpNoDelay(true);
      Socket pinned = track(PinnedTls.connect(host));
      remote = pinned;
      pinned.setTcpNoDelay(true);
      io.execute(() -> copy(local, pinned));
      copy(pinned, local);
    } catch (IOException | RejectedExecutionException disconnected) {
      // An EOF is recoverable. Never fall back to another destination or trust mode.
    } finally {
      release(local);
      release(remote);
      slots.release();
    }
  }

  private void copy(Socket from, Socket to) {
    try {
      byte[] buffer = new byte[16384];
      var input = from.getInputStream();
      var output = to.getOutputStream();
      int count;
      while (!closed && (count = input.read(buffer)) != -1) output.write(buffer, 0, count);
    } catch (IOException disconnected) {
      // Closing both ends also wakes the other reader.
    } finally {
      release(from);
      release(to);
    }
  }

  @Override
  public void close() {
    closed = true;
    release(listener);
    io.shutdownNow();
    // Conscrypt can block while sending close_notify. Never wait for a peer on the UI thread.
    if (!sockets.isEmpty())
      new Thread(() -> sockets.forEach(this::release), "Close workspace").start();
  }
}
