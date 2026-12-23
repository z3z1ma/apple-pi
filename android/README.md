# Apple Pi for Android

The Android companion connects to a running Apple Pi host. It doesn't run agents on the phone or bundle a separate copy of the workspace UI. Android 9 (API 28) or newer, an up-to-date Android System WebView, and a trusted HTTPS route to the host are required. For a private Tailscale host, connect your phone to the same tailnet first.

## Install and pair

1. Download **`apple-pi-android.apk`** and `SHA256SUMS` from the same [GitHub release](https://github.com/z3z1ma/apple-pi/releases). Only releases with Android signing enabled include the APK. This is a direct install, not a Play Store package.
2. Verify the download, then open the APK on your phone. If Android prompts, allow installation from that source just for this install. Alternatively use `adb install -r apple-pi-android.apk` on a trusted computer with USB debugging enabled.
3. On your trusted host, open **Settings → Devices → Pair phone**. Scan the QR code in Apple Pi on the phone, compare the codes on the two screens, then choose **Codes match · Approve** on the host. Don't share the pairing link or approve an unexpected request. If the codes differ, cancel.
4. To disconnect a lost or retired phone, use **Settings → Devices → Revoke… → Revoke access** on the host. Uninstalling the app isn't a substitute for revocation.

To verify the file on Linux (use `shasum -a 256 -c -` instead on macOS):

```sh
grep '  apple-pi-android.apk$' SHA256SUMS | sha256sum -c -
```

The checksum detects a corrupted download. To check publisher continuity independently, compare the SHA-256 certificate digest from the SDK's `apksigner verify --print-certs apple-pi-android.apk` with a known-good copy or a fingerprint from the publisher over another trusted channel. Android requires the same signing identity for in-place updates.

## Background alerts

In the paired app, open **Agents and tasks → Settings → Background alerts → Turn on** and allow Android notifications. Alerts are off by default. The ongoing notification’s **Stop** action turns them off for all computers. Tap **Apple Pi needs you** to open the relevant computer’s pending requests. If Android blocks notifications, allow them in system settings and then turn alerts on again.

The phone keeps a direct HTTPS stream to each saved computer (including future pairings). No cloud push account is required. Only a pending count and an opaque change identifier travel over the alert stream; the notification shows neither the computer nor the question. Each host reports its current local **Needs you** items, not browser deferrals or a history of resolved requests. Revocation closes that phone’s stream.

Keeping connections open costs battery and data. Keep the host awake and Tailscale connected. Android power management and connectivity can delay delivery. Reopen the app after restarting or force-stopping it.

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
