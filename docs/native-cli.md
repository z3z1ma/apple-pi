# Standalone Apple Pi CLI

The normal global CLI installation uses Node 26. The native build packages the host and browser UI in one executable using Bun >= 1.4.5 and a current Rust toolchain with Cargo for the embedded network hub. The executable does not require Node, Bun, the checkout, or `node_modules` at runtime. Build dependencies and external commands used by the host (including Bash and optional verification engines) are still required at their respective stages.

From an installed checkout:

```sh runnable
bun scripts/build-native.ts
node scripts/smoke-native.mjs
```

The build output is `dist/native/apple-pi`, for the build machine's platform and architecture. An alternate output path can be provided as the first argument to either script. The smoke test copies the binary into a separate temporary directory and uses a fresh HOME and a placeholder OpenAI key, checking help, version, bundled OAuth and Bedrock provider loaders, the view checker, desktop startup, local HTTP, bundled prompt discovery and live read-only SQLite queries. On macOS and Linux it also provisions a temporary network team, installs one invitation and checks the saved peer without starting a relay. It launches the host three times against the same state directory, checking the prior host IDs and deliberate shutdowns through the authenticated introspection API after each restart. The Bedrock check constructs a synthetic request and deliberately stops at the payload hook before transport. No provider request is sent. With Google Chrome installed, add `--preview` to the smoke command to render a sample offline using only the copied executable and Chrome.

Run the binary from the workspace directory. The [CLI reference](cli-reference.md) documents the shared public commands, environment, model/auth configuration, state and shutdown. Browser startup is the default; the [desktop shell](desktop.md) uses the same executable. This is not the independent [native Pi extension](native-reference.md).

The native build embeds the Rust relay, compiled UI, core prompt library, lookup data and the Pi package metadata and default theme resources needed by the host. These are selected explicitly; it does not include workspace state, credentials, downloaded verification engines or the Pi configuration in your home directory. Bun environment variable inlining and executable dotenv autoloading are disabled. Pi metadata and theme files are extracted to a process-specific temporary directory and removed on orderly exit; an abrupt kill may leave that directory behind.

**SQLite runtime compatibility.** Bun 1.4.5 on Apple silicon fails the standalone test that closes a WAL database and then opens it directly in read-only mode. Run `bun test test/sqlite-runtime.test.ts` to reproduce that upstream discrepancy. Apple Pi opens its writable store before starting read-only readers on each launch and closes the readers first on shutdown. The native smoke test exercises that lifecycle without disabling the SQLite authorizer or read-only protection. The standalone failure does not demonstrate data loss or a failure to reopen an Apple Pi workspace. The smoke test does not cover live provider inference or every SQLite operation.
