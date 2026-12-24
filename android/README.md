# Apple Pi for Android

The Android companion connects to a running Apple Pi host. It doesn't run agents on the phone or bundle a separate copy of the workspace UI. Android 9 (API 28) or newer, an up-to-date Android System WebView, and a network route to the host are required. Use the same private network as the host or connect through a VPN.

## Install and pair

1. Download **`apple-pi-android.apk`** and `apple-pi-android.apk.sha256` (or `SHA256SUMS` for CI-signed packages) from the same [GitHub release](https://github.com/z3z1ma/apple-pi/releases/latest). This is a direct install, not a Play Store package.
2. Verify the download, then open the APK on your phone. If Android prompts, allow installation from that source just for this install. Alternatively use `adb install -r apple-pi-android.apk` on a trusted computer with USB debugging enabled.
3. Use the [private IP shortcut](#private-ip-without-certificate-setup) or [existing HTTPS](#give-the-host-a-private-https-address). [Pair over SSH](#pair-over-ssh) or, on your trusted host, open **Settings → Devices → Pair phone**. Scan the QR code in Apple Pi on the phone, compare the codes on the two screens, then choose **Codes match · Approve** on the host. Don't share the pairing link or approve an unexpected request. If the codes differ, cancel.
4. To disconnect a lost or retired phone, use **Settings → Devices → Revoke… → Revoke access** on the host. Uninstalling the app isn't a substitute for revocation.

To verify the file on Linux (replace `sha256sum` with `shasum -a 256` instead on macOS):

```sh
sha256sum -c apple-pi-android.apk.sha256
# Or, if the release lists the APK in SHA256SUMS:
grep '  apple-pi-android.apk$' SHA256SUMS | sha256sum -c -
```

The checksum detects a corrupted download. To check publisher continuity independently, compare the SHA-256 certificate digest from the SDK's `apksigner verify --print-certs apple-pi-android.apk` with a known-good copy or a fingerprint from the publisher over another trusted channel. Android requires the same signing identity for in-place updates.

## Private IP without certificate setup

### Desktop or local browser

1. Connect both devices to the same trusted network or VPN. In a local owner window, open **Settings → Devices**. Pick the computer’s address that the phone can reach. For Tailscale, use its `100.x.x.x` address; you don't need Serve. For WireGuard use the tunnel address. The interface name is a hint, not a guarantee of reachability. Keep port `4740` unless it's in use or your network requires another port (1024–65535).
2. Choose **Enable & pair**. Apple Pi starts a separate encrypted listener on that address without interrupting the workspace. Scan in Apple Pi for Android, compare the six digits, then approve on the computer. For an already configured address use **Pair phone**. If replacing a Serve URL with a private IP, this is a new pairing. Revoke the obsolete pairing and remove its saved entry on the phone once you've verified the new one.
3. **Turn off** closes the private listener and clears its startup setting, not saved pairings. Cancelling a QR code does not turn off access. Re-enable the same address and port to reconnect; to permanently remove a device use **Revoke…**. Switching addresses requires a new pairing.

Apple Pi remembers the exact address and port in `mobile-access.json` in the host profile. At startup, if the address is unavailable, Apple Pi stays local rather than switching networks. Reconnect to the VPN and choose **Retry**, or turn it off and select a new address. **Refresh** rescans interfaces. If the host is listening but the phone cannot connect, check the route, VPN access rules and firewall. No public address or wildcard binding is offered. Use a stable private IP and restrict the port to trusted devices.

Startup overrides (`--bind`, `APPLE_PI_PUBLIC_ORIGIN`, custom TLS) take precedence over the saved choice and are not edited from Settings. A saved private listener takes precedence over automatic Serve discovery. If Serve is already detected and you want direct IP instead, stop the dedicated Serve route and refresh after five seconds. Do not change unrelated proxy routes.

### Terminal or older desktop

Use v0.3.1 or later on **both** Android and the host. If **Enable & pair** isn't available in your build, use the CLI. For example, if the host’s WireGuard address is `10.8.0.1`, start it with:

```sh
apple-pi --headless --bind 10.8.0.1:4740
```

In another terminal on that computer run `apple-pi pair`. On Android, choose **Enter code**, type `10.8.0.1:4740` and the six groups of four characters, then [compare and approve](#pair-over-ssh). Scanning the QR or pasting the link works too. No CA installation, DNS entry, reverse proxy or Tailscale account is needed.

- Use the host’s own stable private address, not the phone’s: RFC 1918, CGNAT (`100.64.0.0/10`) or IPv6 ULA (e.g. `[fd42::1]:4740`). Allow the chosen TCP port only from trusted devices. This does not create a tunnel or change firewall rules.
- `--bind` sets the pairing address explicitly; do not combine it with `APPLE_PI_PUBLIC_ORIGIN` or `APPLE_PI_TLS_*`. Include it on every host start. Restart an existing host to change its listener. Omit `--headless` for a local browser view and Settings QR. For iPhone or browser access over the network use the normal HTTPS options below instead.
- Apple Pi creates a self-signed certificate and private key per IP in the host profile (`private-tls-*.pem`). Keep these files private. The phone uses the invitation to authenticate the certificate and saves its fingerprint with that pairing. It never silently accepts a replacement. If the identity changes unexpectedly, check the address, network and host first. After a deliberate replacement, expiry (ten years) or address change, revoke the old pairing, remove the saved host and pair again.
- The workspace uses a separate WebView profile for each such pairing. A short-lived loopback connection stays on the phone; the app checks the saved certificate before forwarding traffic over TLS. This needs a WebView with multiple-profile support. The local port can change on reopen, so browser preferences and drafts may not carry over. Saved hosts and credentials are independent of that port.

## Give the host a private HTTPS address

Without `--bind` or a saved private address, Apple Pi advertises **one origin per host** for mobile pairing, in this order: `APPLE_PI_PUBLIC_ORIGIN` → an active, dedicated Tailscale Serve route to this host → an explicitly configured direct TLS listener. Set environment variables on the **host process at startup**, not just in the pairing terminal. Use a different address per host. Allow only trusted devices through your firewall or VPN policy. Never expose the host publicly or share its origin with another app.

Choose one setup:

- **Tailscale Serve:** Check `tailscale serve status` and your access policy. If free, run `tailscale serve http://127.0.0.1:4740` using the loopback port shown in **Settings → Devices**. Keep it running, wait five seconds and refresh Devices. Apple Pi reads status but never configures Serve. Don’t use Funnel. Stop the proxy **before** stopping the host to prevent forwarding to another process. Desktop can choose a new port on restart; start the CLI first for a stable port.
- **HTTPS reverse proxy:** For example, start `PORT=4740 APPLE_PI_PUBLIC_ORIGIN=https://pi.internal apple-pi --headless`. Use the canonical HTTPS origin (including a nonstandard port, no path or trailing slash). This setting also enables remote browser links when issuing CLI views; it does not start a proxy. On the same machine, a private Caddy site can use:

  ```caddyfile
  pi.internal {
      bind 10.0.0.1
      tls internal
      reverse_proxy 127.0.0.1:4740
  }
  ```

  Use your actual interface address and private DNS name. Preserve the original `Host` including any nondefault port, stream responses without buffering and allow long-lived connections. For Nginx, use `proxy_pass http://127.0.0.1:4740; proxy_set_header Host $http_host; proxy_buffering off; proxy_read_timeout 1h;` in the dedicated TLS site’s `location /`. Avoid logging request bodies and authorization headers.
- **Direct TLS on WireGuard, Headscale or LAN:** Bind one specific interface IP and port, not a wildcard. Use absolute paths to the server certificate chain and its protected PEM key. For example:

  ```sh
  APPLE_PI_PUBLIC_ORIGIN=https://10.0.0.1:8443 \
  APPLE_PI_TLS_BIND=10.0.0.1:8443 \
  APPLE_PI_TLS_CERT=/etc/apple-pi/chain.pem \
  APPLE_PI_TLS_KEY=/etc/apple-pi/key.pem apple-pi --headless
  ```

  Use a certificate with that IP in its IP subject alternative names, or advertise a matching DNS name resolving to it. Omit the first variable to use the bind address as a fallback after Serve. Restart after replacing certificates. Plain HTTP remains loopback-only.

Android accepts system and user-installed CA certificates. For Caddy internal or mkcert, verify and install **only the public root certificate** from a trusted source on your phone. A user CA can vouch for every host in this app, not just one pairing. For these conventional HTTPS routes, an untrusted self-signed leaf, expired certificate or wrong hostname fails closed in both native requests and WebView.

## Pair over SSH

With the host running on Linux or macOS, use a private interactive terminal under the same OS account and `APPLE_PI_STATE_DIR` as the service. For named sign-in, append the owner ID after `pair`.

```sh
ssh -t user@host 'apple-pi pair'
```

1. Choose **Enter code** on Android. Enter **Host** (including the port) and the **Device code** printed in the terminal. Hyphens are optional. Alternatively scan the terminal QR or choose **Enter pairing link** and paste the `applepi://pair?...` URI. All three represent the same five-minute invitation. Don’t share it, record the terminal or put it in logs.
2. Choose **Review host**, verify the address, then **Request pairing**. The phone and terminal now display a separate six-digit number.
3. Only if the numbers match, type those six digits into the terminal and press Enter. Wait for the phone to finish. If anything looks wrong, press Ctrl-C and start again. Pairing grants owner access, including running commands.

## Switch networks and hosts

Open **Settings → Saved hosts**, then pair another computer or tap a saved address. Under **Manage saved hosts → Network/VPN**, choose an optional Tailscale, WireGuard or Other shortcut for each address. If a host is unreachable, open that VPN app or Android VPN settings, switch networks and return. Apple Pi retries on network changes and resume; **Retry** is also available. It doesn’t switch VPNs itself. An outage never removes a pairing. Each address has its own credential, optional certificate pin and last route in Android Keystore-backed encrypted storage.

## Background alerts

In the paired app, open **Agents and tasks → Settings → Background alerts → Turn on** and allow Android notifications. Alerts are off by default. The ongoing notification’s **Stop** action turns them off for all computers. Tap **Apple Pi needs you** to open the relevant computer’s pending requests. If Android blocks notifications, allow them in system settings and then turn alerts on again.

The phone keeps a direct HTTPS stream to each saved computer (including future pairings). No cloud push account is required. Only a pending count and an opaque change identifier travel over the alert stream; the notification shows neither the computer nor the question. Each host reports its current local **Needs you** items, not browser deferrals or a history of resolved requests. Revocation closes that phone’s stream.

Keeping connections open costs battery and data. Keep the host awake and reachable. The generic prompt can appear on the lock screen if Android permits it; the ongoing service controls stay hidden. Android power management and connectivity can delay delivery. Reopen the app after restarting or force-stopping it.

## Build and test

Use JDK 17, Android SDK Platform 36 and Build Tools 35.0.0. Set `ANDROID_HOME` to the SDK directory or set `sdk.dir` in an untracked `android/local.properties`. Open `android/` as a project in Android Studio, or from this directory run:

```sh
./gradlew :app:testDebugUnitTest :app:lintRelease :app:assembleDebug :app:assembleRelease
```

On Windows use `gradlew.bat`. The Gradle 8.13 wrapper verifies its distribution checksum on download. You need the repository's root `package.json`, but no Node, npm install, or desktop toolchain for the Android build. `app/release.gradle` maps `major.minor.patch` to `major × 1,000,000 + minor × 1,000 + patch` (minor and patch each below 1,000). Keep this value increasing across releases.

- **Release** (`com.applepi.mobile`) produces `app/build/outputs/apk/release/app-release-unsigned.apk`. Pull requests and pushes to `main` run unit tests, lint and both builds. Pushes to `main` upload **only the unsigned release APK** for local signing. The **Release** workflow runs the same checks; manually dispatching it never signs Android packages.
- **Debug** (`com.applepi.mobile.debug`) is a separate, debuggable test package with its own pairing. Only an explicit manual **Android** workflow dispatch uploads `android-debug` (`app-debug.apk`, five days). Use a disposable test workspace; never distribute this build as a release. Each fresh runner has a different debug key. Revoke the old debug pairing and uninstall the debug app before switching keys.

## Sign a production build locally (maintainers)

Open the [Android runs on main](https://github.com/z3z1ma/apple-pi/actions/workflows/android.yml?query=branch%3Amain+event%3Apush). Choose a successful push for the exact commit you reviewed. Download the **`android-unsigned`** artifact within five days and extract **`app-release-unsigned.apk`** from the ZIP root into an empty directory. GitHub's artifact download requires sign-in. If you built locally instead, copy `app/build/outputs/apk/release/app-release-unsigned.apk` into that directory.

For CI builds, run `sha256sum app-release-unsigned.apk` (macOS: `shasum -a 256 app-release-unsigned.apk`). Compare the result with the **unsigned APK SHA-256** in that run's job summary, not the ZIP digest. Stop if it differs. The unsigned file cannot be installed.

From that directory, use your existing production keystore and alias (example below). Keep the keystore outside the checkout, enter passwords only at the prompts, and use the same key for all subsequent releases, including GitHub signing. For a first release see the key setup below.

```sh
signer="$ANDROID_HOME/build-tools/35.0.0/apksigner"
"$signer" sign --ks /secure/path/apple-pi.p12 --ks-key-alias apple-pi \
  --out apple-pi-android.apk app-release-unsigned.apk
"$signer" verify --verbose --print-certs apple-pi-android.apk
```

Check the printed SHA-256 certificate fingerprint against your production signing certificate. Only install **`apple-pi-android.apk`**: transfer it to the phone and open it, or run `adb install -r apple-pi-android.apk`. Signing changes the APK digest; calculate a fresh checksum for any file you distribute.

Before shipping, test on a phone: deny then allow camera access, pair over private HTTPS, restart the app, reconnect after a network interruption, and verify that host revocation blocks further access. Test an in-place update from the previous signed release without uninstalling.

## Enable GitHub release signing (maintainers)

Android publication is **off by default**. Protect the `v*` release tags and restrict tag creation to trusted maintainers. Create a GitHub Actions environment named **`android-signing`** restricted to those tags. Review the workflow and release commit before allowing access to the key. Do not put signing secrets in repository-wide secrets, Gradle files or the checkout.

1. Use a dedicated long-lived Android signing key stored outside the repository. If this is the first release, one way to create it on a trusted offline machine is:

   ```sh
   keytool -genkeypair -keystore apple-pi.p12 -storetype PKCS12 -alias apple-pi \
     -keyalg RSA -keysize 4096 -validity 10000
   keytool -list -v -keystore apple-pi.p12 -alias apple-pi
   ```

   Keep an encrypted offline backup of the key and credentials. Losing the key prevents normal updates. Do not generate a fresh key per release.
2. Set these **environment secrets**: `ANDROID_KEYSTORE_BASE64` (single-line Base64 of the keystore file), `ANDROID_STORE_PASSWORD`, `ANDROID_KEY_ALIAS` (e.g. `apple-pi`), `ANDROID_KEY_PASSWORD` (normally the store password for PKCS12). Set the **environment variable** `ANDROID_CERT_SHA256` to the certificate's SHA-256 fingerprint from `keytool`, lowercase with no colons or spaces. Publish that fingerprint independently for users.
3. Set the **repository Actions variable** `APPLE_PI_SIGN_ANDROID` to `true`. Push a protected `vX.Y.Z` tag matching the repository versions through the usual release process.

The build job has no signing credentials. A separate runner downloads only the unsigned APK, signs it with `apksigner`, checks the signature and expected certificate, and passes `apple-pi-android.apk` to release assembly for inclusion in `SHA256SUMS`. With signing enabled, an unprotected release tag, missing credentials, a wrong certificate or a missing APK stops publication rather than falling back to a debug or unsigned APK.
