# Optional human-operated Slack browser sign-in

This launcher is a convenience for **manual Slack use only**. It does not connect the activity factory to Slack, acquire messages, authorize a connector, or establish a live pilot. No browser sign-in or launch was exercised in development/tests.

## Requirements and use

On macOS with Google Chrome already installed at its ordinary `/Applications/Google Chrome.app` location, an authorized human at the local desktop may explicitly run:

```sh
node examples/activity/slack-browser-login.ts
```

No arguments, credentials, or workspace identifiers are required. The command creates/reuses `~/.apple-pi-slack-browser` with owner-only permissions and requests a visible browser window at `https://slack.com/signin`. It rejects a profile root that is a symlink, not a directory, not owned by the current user, or not mode 0700. Use a trusted local account with a private home outside the repository, not a shared, backed-up or synchronized directory; access permissions are not encryption. Existing Chrome policy may limit sign-in or profile separation. Do not work around those policies. Other platforms and Chrome install locations are not supported by this example.

Continue in the normal Chrome interface yourself: verify the Slack site, select the intended workspace, and complete your organization's standard sign-in/SSO/MFA if permitted. Do not put passwords, OTPs or tokens in commands, chat, tool calls or files. The program exits once Chrome is spawned; it cannot tell whether Slack loaded or sign-in succeeded. Close the browser manually when finished. Relaunching uses the same dedicated profile, so Slack may already be signed in if its own session policy permits. No login longevity is promised.

The profile contains ordinary browser state and may contain sensitive sign-in data. Do not inspect, copy, upload, export, back up or reuse that data elsewhere. The launcher does not read browser profile contents, enable remote debugging, automate pages, extract/replay cookies or send authenticated requests. Avoid Chrome account sync or adding unrelated accounts to this profile. To retire the profile, sign out using ordinary Slack UI, close all Chrome windows/processes using the dedicated profile, and remove that dedicated directory using your normal local file manager per organizational policy. Local deletion alone does not revoke remote sessions; use the approved account/session management UI if revocation is needed.

## API access is separate

**Browser login does not supply API authorization.** The existing Slack read client requires an explicitly supplied official OAuth grant. For a separately approved passive feed, follow the [human-only official Slack app setup runbook](../../docs/activity-factory/slack-setup-runbook.md): a dedicated workspace bot, only `channels:read` and `channels:history`, membership in the exact approved public non-shared channel, and an approved secret store. Do not obtain API credentials from the browser. If the official token approval/provisioning path is unavailable, leave the connector blocked. This launcher does not modify the connector or its default NO GO state.

## Offline checks

```sh
node --test test/activity-slack-browser-login.test.ts
npm run check
```

Tests only create temporary dummy directories and inject a fake launcher. No Chrome process is spawned, no Slack traffic is issued, and no real browser profile or credentials are accessed.
