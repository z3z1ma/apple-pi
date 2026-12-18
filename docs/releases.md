# Apple Pi binary releases

[GitHub Releases](https://github.com/z3z1ma/apple-pi/releases) is the download location. These are **experimental prereleases**. Both products use Bun; a known [SQLite issue](native-cli.md) affects reopening a closed WAL database read-only. Use the [Node CLI](../README.md#get-started) for important workspaces. The native builds do not support the Claude Code provider.

## Pick a download

| Platform | Desktop | Standalone CLI |
| --- | --- | --- |
| macOS, Apple silicon | `apple-pi-desktop-macos-arm64.zip` | `apple-pi-macos-arm64.tar.gz` |
| Linux x86-64, built on Ubuntu 24.04 | `apple-pi-desktop-linux-amd64.deb` | `apple-pi-linux-x64.tar.gz` |
| Windows x64 | `apple-pi-desktop-windows-x64-setup.exe` | `apple-pi-windows-x64.exe` |

Download `SHA256SUMS` alongside the asset. For example, on macOS:

```sh runnable
grep '  apple-pi-desktop-macos-arm64.zip$' SHA256SUMS | shasum -a 256 -c -
```

On Linux use `sha256sum -c -` with the matching line. On Windows compare `Get-FileHash .\apple-pi-windows-x64.exe -Algorithm SHA256` with that file's entry. Checksums catch corruption, not a compromised publisher. Check the release notes for macOS signing status; Gatekeeper may block unsigned builds. Windows builds are unsigned.

Extract the ZIP and move `Apple Pi.app` to Applications, or install the `.deb` or Windows setup executable. For CLI-only use, extract the tarball or rename the standalone Windows file to `apple-pi.exe`, then run `apple-pi --version`. See [desktop requirements](desktop.md#build-from-a-checkout) and [native CLI dependencies](native-cli.md); Bash is still required.

## Cut a release

1. Restrict `v*` tag creation, updates and deletions with a GitHub ruleset. Release tags should point to reviewed commits on `main`. Configure signing below before public macOS distribution.
2. Choose `X.Y.Z` (no suffix). Use `npm version X.Y.Z --no-git-tag-version` and set the same version in `src-tauri/tauri.conf.json` and both `Cargo.toml` files. Refresh each Rust lockfile with `cargo metadata --format-version 1 --manifest-path <path-to-Cargo.toml> > /dev/null`. Review and commit the manifests and locks together. Validate with `node scripts/release.mjs check vX.Y.Z`.
3. Run **Actions → Release → Run workflow** on the intended commit's branch. This rehearses all three builds, tests, cask generation and checksum verification. Download the `release` artifact within five days. Manual runs never sign or publish; the cask URL will not work until publication.
4. From that reviewed commit, push just the matching tag. Example for the existing version, **only if not already released**:

   ```sh runnable
   git tag -a v0.2.0 -m 'Apple Pi v0.2.0'
   git push origin refs/tags/v0.2.0
   ```

The [release workflow](../.github/workflows/release.yml) calls the same [CI and desktop jobs](code-quality.md#github-actions) used for pull requests. Only a tag push can reach the write-enabled job. It checks the remote commit again and creates a GitHub prerelease with generated notes, six binaries/installers, `apple-pi.rb` and `SHA256SUMS`. A failed upload can leave a draft: inspect and remove an incomplete draft before retrying. Never replace published assets; fix forward with a new version. Only promote to stable after resolving the SQLite limitation and testing installed builds on actual target machines.

## macOS signing

Set the repository Actions variable `APPLE_PI_SIGN_MACOS` to `true` to require signing on protected release tags. Leave it unset for unsigned experimental builds. Configure these Actions secrets, never repository files:

- `MACOS_CERTIFICATE_BASE64`: base64 of a password-protected `.p12` containing the Developer ID Application certificate and private key. Set `MACOS_CERTIFICATE_PASSWORD` and `APPLE_TEAM_ID` for that identity.
- `APPLE_API_KEY_BASE64`: base64 of an App Store Connect team API key (`.p8`) with notarization access. Also set `APPLE_API_KEY_ID` and `APPLE_API_ISSUER`.

The [signing script](../scripts/sign-macos.sh) signs the relay before embedding, signs the CLI with Bun's JIT entitlement and copies it into the app, then signs the app. It submits all three to Apple, staples the app and verifies Gatekeeper acceptance before packaging. The standalone CLI may need network access for the first ticket check. With signing enabled, unprotected tags, missing credentials or failed notarization stop publication rather than silently falling back.

## Homebrew handoff

Start with a third-party tap, not an assumption of acceptance into `Homebrew/homebrew-cask`. Each release generates a cask for Apple silicon using the **final ZIP's SHA-256** and versioned public URL. It installs the app and links its sidecar as `apple-pi`; remove any conflicting CLI installation first. It deliberately leaves workspace data alone on uninstall.

For a **signed, notarized, published** release, review `apple-pi.rb` and verify its checksum and URL. Add it as `Casks/apple-pi.rb` in a public `z3z1ma/homebrew-tap` repository (create separately if needed). The workflow does not write to another repository. After merging, test on a clean Apple silicon Mac:

```sh runnable
brew tap z3z1ma/tap
brew audit --cask --strict --online z3z1ma/tap/apple-pi
brew install --cask z3z1ma/tap/apple-pi
apple-pi --version
open -a 'Apple Pi'
```

Quit the app, then test `brew uninstall --cask z3z1ma/tap/apple-pi`. For subsequent versions update the cask from the new release and test `brew upgrade --cask z3z1ma/tap/apple-pi`. Before proposing an upstream cask, check the current [Homebrew acceptance criteria](https://docs.brew.sh/Acceptable-Casks) including stability, notability and signing, and follow the [cask contribution guide](https://docs.brew.sh/Adding-Software-to-Homebrew#casks). Do not submit an experimental or unsigned release.
