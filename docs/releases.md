# Apple Pi binary releases

[GitHub Releases](https://github.com/z3z1ma/apple-pi/releases) is the download location. Both products use Bun. Its [SQLite compatibility issue](native-cli.md) concerns standalone read-only access after the last writer closes, not queries against a running workspace. The native builds do not support the Claude Code provider.

## Pick a download

| Platform | Desktop | Standalone CLI |
| --- | --- | --- |
| macOS, Apple silicon | `apple-pi-desktop-macos-arm64.zip` | `apple-pi-macos-arm64.tar.gz` |
| macOS, Intel x86-64 | `apple-pi-desktop-macos-x64.zip` | `apple-pi-macos-x64.tar.gz` |
| Linux x86-64, built on Ubuntu 24.04 | `apple-pi-desktop-linux-amd64.deb` | `apple-pi-linux-x64.tar.gz` |
| Linux ARM64, built on Ubuntu 24.04 | — | `apple-pi-linux-arm64.tar.gz` |
| Windows x64 | `apple-pi-desktop-windows-x64-setup.exe` | `apple-pi-windows-x64.exe` |

Download `SHA256SUMS` alongside the asset. For example, on Apple silicon (replace `arm64` with `x64` on Intel):

```sh runnable
grep '  apple-pi-desktop-macos-arm64.zip$' SHA256SUMS | shasum -a 256 -c -
```

On Linux use `sha256sum -c -` with the matching line. On Windows compare `Get-FileHash .\apple-pi-windows-x64.exe -Algorithm SHA256` with that file's entry. Checksums catch corruption, not a compromised publisher. Check the release notes for macOS signing status; Gatekeeper may block unnotarized builds. Windows builds are unsigned.

Extract the ZIP and move `Apple Pi.app` to Applications, or install the `.deb` or Windows setup executable. For CLI-only use, extract the tarball or rename the standalone Windows file to `apple-pi.exe`, then run `apple-pi --version`. See [desktop requirements](desktop.md#build-from-a-checkout) and [native CLI dependencies](native-cli.md); Bash is still required.

## Cut a release

1. Restrict `v*` tag creation, updates and deletions with a GitHub ruleset. Release tags should point to reviewed commits on `main`. Configure signing below before stable macOS distribution.
2. Choose `X.Y.Z` (no suffix). Use `npm version X.Y.Z --no-git-tag-version` and set the same version in `src-tauri/tauri.conf.json` and both `Cargo.toml` files. Refresh each Rust lockfile with `cargo metadata --format-version 1 --manifest-path <path-to-Cargo.toml> > /dev/null`. Review and commit the manifests and locks together. Validate with `node scripts/release.mjs check vX.Y.Z`.
3. Run **Actions → Release → Run workflow** on the intended commit's branch. This rehearses all five builds, tests, formula and cask generation and checksum verification. Download the `release` artifact within five days. Manual runs use ad-hoc app signing only and never publish; the Homebrew URLs will not work until publication.
4. From that reviewed commit, push just the matching tag. Example for the existing version, **only if not already released**:

   ```sh runnable
   git tag -a v0.2.1 -m 'Apple Pi v0.2.1'
   git push origin refs/tags/v0.2.1
   ```

The [release workflow](../.github/workflows/release.yml) calls the same [CI and desktop jobs](code-quality.md#github-actions) used for pull requests. Only a tag push can reach the write-enabled job. It checks the remote commit again and creates a GitHub prerelease with generated notes, nine binaries/installers, `apple-pi-cli.rb`, `apple-pi.rb` and `SHA256SUMS`. A failed upload can leave a draft: inspect and remove an incomplete draft before retrying. Never replace published assets; fix forward with a new version. Only promote to stable after testing installed builds on actual target machines.

## macOS signing

By default, the desktop workflow ad-hoc signs the macOS app for free on both architectures. It signs the CLI and copies it into the app, then runs `codesign --force --sign -` on the app bundle to seal its executable, Info.plist and resources. CI verifies the signature before packaging and after Homebrew installation and upgrade. This checks bundle integrity, not publisher identity. Gatekeeper can still reject a quarantined ad-hoc signed app.

Developer ID signing and notarization run on GitHub-hosted macOS runners, not the developer's Mac. Switching computers does not require reconfiguring release signing. You need an [Apple Developer Program](https://developer.apple.com/programs/) membership and access to the team's certificates and App Store Connect keys. Keep encrypted backups of the signing identity and key in a secure vault: GitHub secrets cannot be downloaded.

Create a `macos-signing` GitHub environment restricted to **tags** matching `v*`, with protected tags as described above. Store these **environment secrets** there, never in repository files:

- `MACOS_CERTIFICATE_BASE64`: base64 of a password-protected `.p12` containing the Developer ID Application certificate and private key. Set `MACOS_CERTIFICATE_PASSWORD` and `APPLE_TEAM_ID` for that identity.
- `APPLE_API_KEY_BASE64`: base64 of an App Store Connect team API key (`.p8`) with notarization access. Also set `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

From a trusted Mac, export the Developer ID Application identity **with its private key** from Keychain Access as a password-protected `.p12`. Download the App Store Connect team API key once and store it securely. With `gh` authenticated to the repository, run these commands from the checkout, substituting paths outside it. The four commands without a pipe prompt for the value privately.

```sh runnable
base64 < /secure/path/DeveloperID.p12 | gh secret set MACOS_CERTIFICATE_BASE64 --env macos-signing
gh secret set MACOS_CERTIFICATE_PASSWORD --env macos-signing
gh secret set APPLE_TEAM_ID --env macos-signing
base64 < /secure/path/AuthKey.p8 | gh secret set APPLE_API_KEY_BASE64 --env macos-signing
gh secret set APPLE_API_KEY_ID --env macos-signing
gh secret set APPLE_API_ISSUER --env macos-signing
gh secret list --env macos-signing
```

Confirm all six names, then run `gh variable set APPLE_PI_SIGN_MACOS --body true` to require signing on future releases. Leave the variable unset to build without Developer ID or notarization. Test a new release to verify signing and notarization; manual workflow runs intentionally cannot access this environment.

The [signing script](../scripts/sign-macos.sh) signs the relay before embedding, signs the CLI with Bun's JIT entitlement and copies it into the app, then signs the app. It submits all three to Apple, staples the app and verifies Gatekeeper acceptance before packaging. The standalone CLI may need network access for the first ticket check. With signing enabled, unprotected tags, missing credentials or failed notarization stop publication rather than silently falling back.

## Homebrew

Starting with v0.2.1, the **formula** installs the standalone `apple-pi` command on Apple silicon and Intel Macs and on ARM64 and x86-64 Linux. The **cask** installs both the app and command on either Mac architecture. Choose one; both provide the same executable name. No Node or Bun installation is needed.

**WSL2:** use [Homebrew for Linux](https://docs.brew.sh/Homebrew-on-Linux) inside your distribution, not PowerShell. A recent Ubuntu distribution matching the release build is a good starting point. Run `apple-pi` in a project under your Linux home directory. If a browser doesn’t open, paste the private sign-in URL from the terminal into your Windows browser with localhost forwarding enabled. Keep the URL private. The host, credentials, tools and agents run inside Linux; the Windows browser only displays the workspace. CI tests native Ubuntu, not WSL2 integration or WSL1.

The [third-party tap](https://github.com/z3z1ma/homebrew-tap) tracks GitHub releases. **The CLI formula does not require a paid Apple developer account.** The macOS workflow ad-hoc signs the CLI on both architectures unless Developer ID signing is enabled. A normal Homebrew formula install does not quarantine the command. CI verifies the installed signature and checks for quarantine on both Mac architectures before running the CLI. Ad-hoc signing does not identify the publisher or provide notarization.

The desktop cask and browser downloads are different: Gatekeeper may block a quarantined build without Developer ID signing and notarization. Read the release notes before installing. The cask installs `Apple Pi.app` and links its bundled `apple-pi` CLI; remove conflicting CLI installations first. Only trust the tap after reviewing it.

```sh runnable
brew tap z3z1ma/tap
# If Homebrew requires explicit trust: brew trust --tap z3z1ma/tap
brew install z3z1ma/tap/apple-pi
# Or, on macOS, instead of the formula:
# brew install --cask z3z1ma/tap/apple-pi
```

Both packages are named `apple-pi`. A “Treating … as a formula” warning is expected for the CLI; add `--formula` to silence it.

Use `brew upgrade --formula z3z1ma/tap/apple-pi` or `brew uninstall --formula z3z1ma/tap/apple-pi` for the formula. Quit the app before `brew upgrade --cask z3z1ma/tap/apple-pi` or `brew uninstall --cask z3z1ma/tap/apple-pi`. Uninstall leaves workspace data alone.

Each Mac and Linux job uses `bash scripts/smoke-formula.sh` to install, upgrade, test and remove the host CLI archive in an isolated prefix. Each macOS desktop job runs `bash scripts/smoke-cask.sh` in an isolated Homebrew prefix. It installs the packaged ZIP under a synthetic predecessor version, upgrades to the generated cask, checks the app and CLI link, then verifies removal. It does not launch unnotarized downloads.

After publication, the `homebrew` job verifies both Homebrew definitions and all six downloads against the build checksums and pushes `Formula/apple-pi.rb` and `Casks/apple-pi.rb` to the tap. It skips older versions and requires identical bytes for the same version. For transient failures rerun only failed jobs, not publication. To configure or rotate credentials, register a dedicated write-enabled SSH deploy key **only on the tap**. Store the private key as `HOMEBREW_TAP_KEY` in the source repository's `homebrew` environment restricted to `v*` tags. Keep the tag protection ruleset in place.
