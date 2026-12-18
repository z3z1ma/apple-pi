#!/bin/bash
# Run from the checkout root after release.mjs package on Apple silicon.
set -euo pipefail
[[ $(uname -sm) == 'Darwin arm64' ]] || { echo 'Requires Apple silicon macOS' >&2; exit 1; }
work=$(mktemp -d /private/tmp/apple-pi-cask.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM

# Generate exactly the release cask, without touching other staged assets.
zip=apple-pi-desktop-macos-arm64.zip
release=$work/dist/release
mkdir -p "$release" "$work/hub" "$work/src-tauri"
cp "${1:-dist/release/$zip}" "$release/$zip"
cp package{,-lock}.json "$work"
cp hub/Cargo.{toml,lock} "$work/hub"
cp src-tauri/{Cargo.toml,Cargo.lock,tauri.conf.json} "$work/src-tauri"
script=$PWD/scripts/release.mjs
cd "$work"
node "$script" cask apple-pi/smoke
version=$(node -p 'require("./package.json").version')
ditto -x -k "$release/$zip" reference

# Isolate the entire prefix, not just --appdir: brew writes to bin, Caskroom,
# and Library/Taps. Never unlink, overwrite or uninstall a user's copy.
repo=$(brew --repository)
prefix=$work/brew
export HOME=$work/home XDG_CONFIG_HOME=$work/config HOMEBREW_CACHE=$work/cache HOMEBREW_TEMP=$work/tmp
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ANALYTICS=1 HOMEBREW_NO_INSTALL_CLEANUP=1
unset HOMEBREW_CASK_OPTS
apps=$work/Applications
mkdir -p "$HOME" "$HOMEBREW_TEMP" "$apps"
git clone -q --local "$repo" "$prefix"
vendor=Library/Homebrew/vendor/portable-ruby
if [[ -d $repo/$vendor ]]; then ditto "$repo/$vendor" "$prefix/$vendor"; fi
brew=$prefix/bin/brew
[[ $("$brew" --prefix) == "$prefix" && $("$brew" --repository) == "$prefix" ]]
tap=$prefix/Library/Taps/apple-pi/homebrew-smoke
mkdir -p "$tap/Casks"
git init -q "$tap"
cask=$tap/Casks/apple-pi.rb
name=apple-pi/smoke/apple-pi
if "$brew" help trust >/dev/null 2>&1; then "$brew" trust --tap apple-pi/smoke; fi

# Exercise Homebrew's version transition using one real payload for both
# revisions. Only the download location and predecessor version are synthetic.
sed "s|^  url .*|  url \"file://$release/$zip\"|" "$release/apple-pi.rb" > current.rb
grep -Fqx "  url \"file://$release/$zip\"" current.rb
sed 's/^  version .*/  version "0.0.0"/' current.rb > "$cask"
app=$apps/Apple\ Pi.app
cli=$prefix/bin/apple-pi
room=$prefix/Caskroom/apple-pi
check_install() {
  [[ -d $room/$1 && -x $app/Contents/MacOS/apple-pi-desktop ]]
  [[ $(/usr/libexec/PlistBuddy -c 'Print CFBundleShortVersionString' "$app/Contents/Info.plist") == "$version" ]]
  [[ -L $cli && -x $cli && $cli -ef $app/Contents/MacOS/apple-pi ]]
  cmp "$cli" 'reference/Apple Pi.app/Contents/MacOS/apple-pi'
  # Keep quarantine intact. Don't execute unnotarized downloads.
  if [[ ${APPLE_PI_SIGN_MACOS:-} == true ]]; then [[ $("$cli" --version) == "$version" ]]; fi
  echo "Verified cask $1: desktop and CLI payload $version"
}
"$brew" install --cask --appdir="$apps" --require-sha "$name"
check_install 0.0.0
cp current.rb "$cask"
"$brew" upgrade --cask --appdir="$apps" --require-sha "$name"
check_install "$version"
[[ ! -e $room/0.0.0 ]]
"$brew" uninstall --cask "$name"
for path in "$cli" "$app" "$room"; do [[ ! -e $path && ! -L $path ]]; done
echo 'Verified cask uninstall: app, CLI link and Caskroom entry removed'
