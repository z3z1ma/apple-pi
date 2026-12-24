#!/bin/bash
# Two isolated signing steps on a disposable macOS release runner. Never
# execute build scripts or the binaries being signed with signing credentials.
set +x
set -euo pipefail
umask 077
fail() { echo "macOS signing: $*" >&2; exit 1; }
[[ ${APPLE_PI_SIGN_MACOS:-} == true && ${GITHUB_ACTIONS:-} == true &&
   ${GITHUB_EVENT_NAME:-} == push && ${GITHUB_REF_PROTECTED:-} == true &&
   ${GITHUB_REF:-} =~ ^refs/tags/v[0-9]+\.[0-9]+\.[0-9]+$ && $OSTYPE == darwin* ]] ||
  fail 'requires explicit opt-in on a protected vX.Y.Z tag push on macOS'
: "${RUNNER_TEMP:?}" "${MACOS_CERTIFICATE_BASE64:?}" "${MACOS_CERTIFICATE_PASSWORD:?}" "${APPLE_TEAM_ID:?}"
[[ $APPLE_TEAM_ID =~ ^[A-Z0-9]{10}$ ]] || fail 'invalid team ID'
export -n MACOS_CERTIFICATE_BASE64 MACOS_CERTIFICATE_PASSWORD APPLE_API_KEY_BASE64
export PATH=/usr/bin:/bin:/usr/sbin:/sbin
relay="$RUNNER_TEMP/apple-pi-hub-signed"
checker="$RUNNER_TEMP/everystate-signed"
if [[ $# == 1 && $1 == --embedded ]]; then
  arch=$(uname -m)
  if [[ $arch == x86_64 ]]; then arch=x64; fi
  binary="node_modules/everystate/native/darwin-$arch/everystate"
  [[ -x $binary ]] || fail 'install everystate first'
  [[ -x hub/target/release/apple-pi-hub ]] || fail 'build the relay first'
else
  [[ $# == 2 ]] || fail 'expected --embedded or APP_PATH CLI_PATH'
  app=$1
  cli=$2
  sidecar="$app/Contents/MacOS/apple-pi"
  [[ -x $cli && -x $sidecar && -x $relay && -x $checker ]] || fail 'missing CLI, sidecar or signed executables'
  : "${APPLE_API_KEY_BASE64:?}" "${APPLE_API_KEY_ID:?}" "${APPLE_API_ISSUER:?}"
fi

work=$(mktemp -d "$RUNNER_TEMP/sign-macos.XXXXXXXX")
keychain="$work/signing.keychain-db"
cleanup() {
  security delete-keychain "$keychain" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
trap 'exit 1' HUP INT TERM
password=$(openssl rand -hex 32)
printf '%s' "$MACOS_CERTIFICATE_BASE64" | base64 -D > "$work/identity.p12"
security create-keychain -p "$password" "$keychain"
security unlock-keychain -p "$password" "$keychain"
security import "$work/identity.p12" -k "$keychain" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$keychain" >/dev/null
identity=$(security find-identity -v -p codesigning "$keychain" |
  awk -v team="($APPLE_TEAM_ID)\"" '/"Developer ID Application: / && index($0,team) {print $2}')
[[ $identity =~ ^[A-Fa-f0-9]{40}$ ]] || fail 'expected one valid Developer ID Application identity for the specified team'
sign() {
  codesign --keychain "$keychain" --force --timestamp --options runtime --sign "$identity" "$@"
}
verify() {
  codesign --verify --strict -R="anchor apple generic and certificate leaf[subject.OU] = \"$APPLE_TEAM_ID\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" "$1"
}
if [[ $# == 1 ]]; then
  cp hub/target/release/apple-pi-hub "$work/relay"
  sign --identifier com.apple-pi.hub "$work/relay"
  verify "$work/relay"
  mv "$work/relay" "$relay"
  cp "$binary" "$work/everystate"
  sign --identifier com.apple-pi.everystate "$work/everystate"
  verify "$work/everystate"
  mv "$work/everystate" "$checker"
  exit 0
fi

# Refuse stale or unsigned assets even when the outer host builds successfully.
verify "$relay"
verify "$checker"
python3 -IS - "$cli" "$relay" "$checker" <<'PY'
import mmap, pathlib, sys
with open(sys.argv[1], 'rb') as file, mmap.mmap(file.fileno(), 0, access=mmap.ACCESS_READ) as host:
    for asset in sys.argv[2:]:
        if host.find(pathlib.Path(asset).read_bytes()) < 0:
            sys.exit(f'{asset} missing from Bun executable')
PY
sign --identifier com.apple-pi.cli --entitlements scripts/bun-entitlements.plist "$cli"
verify "$cli"
# Use exactly the same signed Bun image in both products. Do not propagate
# the JIT entitlement to Rust code by signing recursively.
cp "$cli" "$sidecar"
sign "$app"
verify "$app"
codesign --verify --deep --strict "$app"

# Submit loose Mach-Os too: the service cannot discover embedded executables.
# Only the app supports stapling; Gatekeeper fetches CLI tickets online.
mkdir "$work/submission"
ditto "$app" "$work/submission/Apple Pi.app"
cp "$cli" "$work/submission/apple-pi"
cp "$relay" "$work/submission/apple-pi-hub"
cp "$checker" "$work/submission/everystate"
ditto -c -k --keepParent "$work/submission" "$work/submission.zip"
printf '%s' "$APPLE_API_KEY_BASE64" | base64 -D > "$work/key.p8"
xcrun notarytool submit "$work/submission.zip" --key "$work/key.p8" \
  --key-id "$APPLE_API_KEY_ID" --issuer "$APPLE_API_ISSUER" --wait --timeout 30m \
  --output-format plist > "$work/result.plist"
plutil -p "$work/result.plist"
[[ $(plutil -extract status raw "$work/result.plist") == Accepted ]] || fail 'notarization was not accepted'
xcrun stapler staple "$app"
xcrun stapler validate "$app"
codesign --verify --deep --strict "$app"
spctl --assess --type execute --verbose "$app"
