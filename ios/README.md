# Apple Pi for iPhone

A source-only companion for iOS 17 or newer. The host runs the agents and serves the workspace; the app handles pairing, saved hosts and reconnection. No App Store or TestFlight download is provided.

## Build

Open `ApplePi.xcodeproj` in Xcode 16 or newer with the iOS platform installed. Choose the **ApplePi** scheme. For your own iPhone, select a development team and a unique bundle identifier under **Signing & Capabilities**, select your phone and run. Keep that identifier and team for updates so the app retains access to its Keychain items. No packages, Node installation or embedded server are needed.

For an unsigned compile check and offline validation of pairing links and route filtering, from the repository root:

```sh
mkdir -p .scratch
xcodebuild -project ios/ApplePi.xcodeproj -scheme ApplePi \
  -destination 'generic/platform=iOS' -derivedDataPath .scratch/ios-dd \
  CODE_SIGNING_ALLOWED=NO build
swiftc ios/ApplePi/Origin.swift ios/Tests/main.swift -o .scratch/ios-tests
.scratch/ios-tests
```

The unsigned build cannot be installed on a phone.

## Connect

1. On the computer, open **Settings → Devices** in a local owner session. Follow the private HTTPS instructions. Use a dedicated DNS name or canonical IPv4 address with a certificate trusted by iOS. For Tailscale Serve, connect both devices to the same tailnet.
2. Choose **Pair phone**. Keep that screen open. In Apple Pi on iPhone, choose **Scan QR code**. If scanning is unavailable, use **Can’t scan? → Copy pairing link** on the host and **Use a pairing link** on the phone. The link is secret; clear the clipboard after use.
3. Check the hostname and port before requesting approval. Compare all six digits, including leading zeros, and approve on the computer only if they match. Pairing grants owner access. If anything looks wrong, cancel on both screens. Links expire after five minutes.
4. The last selected host opens on startup. Use **Settings → Saved hosts** to switch, pair another host or forget one. Save edits before switching. If the phone is offline when forgetting, or is lost, revoke its access in **Settings → Devices** on the computer. Never rely on uninstalling the app to revoke access.

Device credentials and saved workspace routes are stored in this iPhone’s unlocked-only Keychain. The native HTTPS client rejects redirects. Each launch uses a fresh nonpersistent WebKit store and a short-lived code, not a device credential. Main-frame navigation stays on the paired origin. The app does not register a public URL handler. Reopening a workspace can restore the route, not unsaved page state.

Before distributing a build, test on a phone: deny camera access and pair manually, scan a fresh QR code, check a mismatch and cancellation, switch hosts, restart, background and resume, interrupt the network, share an attachment, and verify host-side revocation blocks reconnecting.
