# Slack browser session intake

This is the V1-style Slack sign-in flow: a human signs into Slack in an ordinary browser, and the activity recipe stores the resulting opaque web session in a private local jar. The jar contains the workspace's `xoxc-…` token and the `d` cookie. It is not an OAuth app token and must be treated as a credential.

## Sign in

```sh
SLACK_BROWSER_PROFILE="$HOME/.apple-pi-slack-browser" \
  node examples/activity/slack-session-login.ts
```

A visible browser opens Slack. Complete the normal sign-in and workspace selection yourself. The helper polls the signed-in page for the workspace token and cookie, verifies them with Slack's read-only `auth.test`, and atomically writes the jar to `~/.apple-pi-activity/slack-session.json` with owner-only permissions. It closes the browser when capture finishes or after 15 minutes. No token or cookie is printed.

Check an existing jar without displaying it:

```sh
node examples/activity/slack-session-login.ts --check
```

The jar reader refuses symlinks, non-private files, wrong owners, malformed values and non-browser token formats. Keep the profile and jar private; do not commit, checkpoint, export or paste them into chat. This is a convenience for a trusted local operator, not isolation from other processes running as the same OS user.

## Use the session

`SlackWebReadClient` accepts either the existing `authorization: "Bearer …"` OAuth configuration or `session: { token, cookie }`. Browser sessions authenticate requests with the token and `Cookie: d=…`, matching the signed-in web client. `runSlackSessionShadow` composes that client with the existing scoped, passive Slack adapter. It requires the session workspace to match the configured workspace and retains only the approved public channel history in list mode. It does not install a service, wake an agent or dispatch tasks.

The session is not a replacement for operator approval of the workspace, channel, retention or request budget. Revoke the Slack session and delete the jar/profile when retiring access. Browser sign-in does not itself grant the separate official app token used by `slack-shadow.ts`.

Offline tests:

```sh
node --test test/activity-slack-session.test.ts test/activity-slack-read-client.test.ts
npm run check
```

## Browser transport note

Slack may reject the same session request from a generic Node HTTP client while accepting it from the signed-in browser. `slack-browser-transport.ts` therefore executes the fixed Slack API calls inside the persistent Chrome context, installing the jar's `d` cookie when needed. It maps API URLs to same-origin browser fetches, never navigates arbitrary URLs, and returns ordinary `Response` objects to the existing client. This is the transport used by the live passive pilot.
