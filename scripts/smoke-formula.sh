#!/bin/bash
# Exercise the actual native archive without linking into the user's prefix.
set -euo pipefail
case $(uname -s) in
  Darwin) os=macos ;;
  Linux) os=linux ;;
  *) exit 1 ;;
esac
case $(uname -m) in
  arm64|aarch64) arch=arm64 ;;
  x86_64) arch=x64 ;;
  *) exit 1 ;;
esac
work=$(mktemp -d "$HOME/apple-pi-formula.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
trap 'exit 1' HUP INT TERM
release=$work/dist/release
mkdir -p "$release" "$work/hub" "$work/src-tauri"
# A wrong OS or architecture must select a non-installable archive.
for file in apple-pi-{macos,linux}-{arm64,x64}.tar.gz; do echo incompatible > "$release/$file"; done
archive=apple-pi-$os-$arch.tar.gz
cp "dist/release/$archive" "$release/$archive"
cp package{,-lock}.json "$work"
cp hub/Cargo.{toml,lock} "$work/hub"
cp src-tauri/{Cargo.toml,Cargo.lock,tauri.conf.json} "$work/src-tauri"
script=$PWD/scripts/release.mjs
cd "$work"
node "$script" formula apple-pi/smoke
version=$(node -p 'require("./package.json").version')
prefix=$work/brew
if [[ $os == macos ]]; then
  repo=$(brew --repository)
  git clone -q --local "$repo" "$prefix"
  vendor=Library/Homebrew/vendor/portable-ruby
  if [[ -d $repo/$vendor ]]; then ditto "$repo/$vendor" "$prefix/$vendor"; fi
else
  git clone -q --depth=1 --branch 7.0.21 https://github.com/Homebrew/brew.git "$prefix"
fi
export HOME=$work/home XDG_CONFIG_HOME=$work/config HOMEBREW_CACHE=$work/cache HOMEBREW_TEMP=$work/tmp
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_ANALYTICS=1 HOMEBREW_NO_INSTALL_CLEANUP=1
brew=$prefix/bin/brew
mkdir -p "$HOME" "$HOMEBREW_TEMP"
[[ $("$brew" --prefix) == "$prefix" && $("$brew" --repository) == "$prefix" ]]
tap=$prefix/Library/Taps/apple-pi/homebrew-smoke
mkdir -p "$tap/Formula"
git init -q "$tap"
formula=$tap/Formula/apple-pi.rb
name=apple-pi/smoke/apple-pi
if "$brew" help trust >/dev/null 2>&1; then "$brew" trust --tap apple-pi/smoke; fi
sed "s|https://github.com/apple-pi/smoke/releases/download/v#{version}/|file://$release/|" "$release/apple-pi-cli.rb" > current.rb
grep -Fq "file://$release/$archive" current.rb
sed 's/^  version .*/  version "0.0.0"/' current.rb > "$formula"
cli=$prefix/bin/apple-pi
# The public tap has both definitions. An unqualified install must select the CLI.
mkdir -p "$tap/Casks"
for file in "$release"/apple-pi-desktop-macos-{arm64,x64}.zip; do echo unused > "$file"; done
node "$script" cask apple-pi/smoke
cp "$release/apple-pi.rb" "$tap/Casks/apple-pi.rb"
"$brew" install "$name"
[[ -x $cli && $cli -ef $prefix/Cellar/apple-pi/0.0.0/bin/apple-pi ]]
cp current.rb "$formula"
"$brew" upgrade --formula "$name"
[[ -x $cli && $cli -ef $prefix/Cellar/apple-pi/$version/bin/apple-pi ]]
if [[ $os == macos && $arch == arm64 ]]; then
  # Bun already ad-hoc signs Apple silicon builds. Verify the installed image
  # without re-signing it (which would replace a future Developer ID signature).
  installed=$prefix/Cellar/apple-pi/$version/bin/apple-pi
  codesign --verify --strict "$installed"
  if xattr -p com.apple.quarantine "$installed" >/dev/null 2>&1; then
    echo 'Unexpected quarantine attribute on the Homebrew formula CLI' >&2
    exit 1
  fi
fi
"$brew" test "$name"
"$brew" uninstall --force --formula "$name"
[[ ! -e $cli && ! -L $cli && ! -d $prefix/Cellar/apple-pi ]]
echo "Verified $archive: install, upgrade to $version, test and uninstall"
