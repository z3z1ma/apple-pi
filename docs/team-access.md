# Named browser access

Use this for a **trusted group** sharing one browser host. This gives people access to the existing host record, not just a fresh team inbox. Use a dedicated host if the existing history or work is private. A named roster does not by itself [connect machines](network.md).

## Start and sign in

Without `APPLE_PI_USERS_FILE`, the host issues solo owner links. The display name comes from the OS account, with `USER`, `LOGNAME`, `USERNAME`, then `Local owner` as fallbacks. The stable ID is `solo`; a matching username or display label never grants access.

For named access, save a UTF-8 JSON file outside shared project directories, for example:

```json
{
  "users": [
    { "id": "alex", "name": "Alex", "role": "owner" },
    { "id": "sam", "name": "Sam" }
  ]
}
```

Start the browser CLI with `APPLE_PI_USERS_FILE=/absolute/path/to/users.json apple-pi`. Use the [CLI configuration](cli-reference.md#startup-configuration) for a reverse proxy on a trusted network. Named access is not supported by the desktop shell. The CLI prints links labelled by ID instead of opening a browser as the first person. Give each person **only their own link**, privately. Anyone with access to the host OS account or the console output can sign in as any listed person. Protect the roster against writes too: changing a role takes effect at the next host startup.

- `users` must be a nonempty array. No other fields are accepted except those shown. A missing, unreadable, empty, malformed or invalid configured file fails startup rather than falling back to solo.
- Choose unique, case-sensitive IDs of 1–64 ASCII characters. Start with a letter or digit; subsequent characters can also be `.`, `_` or `-`. `solo` is reserved. Never reassign an ID: it identifies the same person for pending questions, history and local browser state. Keep the ID when renaming someone. Labels may coincide; names must be nonblank and at most 100 characters after trimming, without embedded control characters.
- Role is `owner` or `member` (default). No owner is inferred, even in a one-person roster. If everyone is a member, nobody has browser administration rights. The OS operator can still stop the host and edit the file.

## Links, tabs and revocation

A link proves identity by possession. Its code is in the URL fragment; it expires after 15 minutes and works once. Press Enter in the host terminal for fresh links. Local and configured remote links are independent. Issuing another link does not revoke previous links or sessions.

Each exchange creates a distinct session, with a separate bearer credential held in browser session storage. Reloading or reconnecting with it keeps the same person. Several sessions can represent that person; tabs can also share a session. Presence tracks tabs separately. Neither a public session ID nor a label, message body, draft or URL parameter substitutes for the bearer credential. For example, Sam writing “From: Alex” still produces a message from `person:sam`.

**To revoke access, stop the host, change the roster and restart.** Editing the file or launching another view on the live host does not reload it. Sessions have no separate idle timeout. Stopping the server ends live streams and invalidates all sessions and unspent codes. Issue fresh links to the remaining users. Renaming a person does not rewrite previous message authorship, and adding a roster does not assign old anonymous history to anyone.

Use separate browser profiles on shared devices. Named draft and reading keys distinguish people, while solo retains the old keys; browser storage is not a security boundary. A fresh sign-in link starts a new identity check; a used or invalid link does not silently sign in as the previous viewer. Closing a tab is not host-side revocation.

## What each person can do

- **Members and owners** can watch local agent activity, read shared records including messages, transcripts, tasks, decisions and attachments, exchange messages and attachments, and use presence. Treat directed messages as addressed, not confidential. Only the addressed person can answer a directed [decision](elicitation.md), even when the other viewer is an owner. Other signed-in people may contribute advice without deciding. For notes from people, `human` addresses people collectively. Agents use `elicit` for questions and one-way notices, with `to:"person:<id>"` for one person or no target for everyone. Sending to an existing agent can wake it, but member mail cannot release a hold.
- **Owners** additionally control the local installation: agent creation, lifecycle and model settings; stop, retire and shutdown; terminal access; files, directories, prompts and Git; services, generated views, proposals, scripts and general operations including SQL introspection. A member calling those routes directly is refused, not merely missing a button. Shared history may itself contain paths, commands, file contents or secrets; this is not a sandbox.
- **Network access** is separate: [connected hosts](network.md) each represent one owner and do not accept a named roster.

Agents and shell commands run with the executing OS account's permissions. A message can influence a powerful agent even when the sender cannot directly open a terminal. Do not grant access to people you would not trust in that environment.

## Share a tab or follow a teammate

In a named session, open **Live collaborators** (the circle and count in the top bar). **Share this tab** is off until you enable it. Each sharing tab appears separately, even if two tabs use the same sign-in. Only people on the same browser server can see one another here. Named presence never crosses to another browser server.

- Sharing shows your name, person ID, a short tab label and, when applicable, the active agent or local task. Only the primary pane shares a location. Other places, including terminals, expose no navigation target. Drafts, side panels, terminal input, scroll positions and arbitrary URL parameters are not sent.
- Choose **Follow** beside a tab on a shared record. The primary view follows that tab between shared records, pausing on other surfaces. A follower does not relay the leader's location. Use **Stop following**, navigate or start typing to leave. Following grants no additional access and does not copy inputs, run commands or change the target of an in-flight save.
- In **Nucleus**, a ◎ badge marks the agent a person has centered or selected. Their pointer follows a hovered agent even if your orbits differ. Free-space positions are approximate and shown only with the same center and lens. **Follow** centers their active agent without copying the camera, opening a reader or moving your own pointer. Replay does not share a location.
- Two owners can independently open the same Codebase file and point to lines with the mouse. A pointer includes a line and a digest of directory identity, path and saved revision, not file contents. A different revision, a different directory, a dirty buffer, a save in progress or a diff hides the pointer. File pointers never navigate another tab.
- Uncheck **Share this tab** to disappear. Reloading starts private again. A tab that stops responding expires after 10 seconds; following does not silently switch to another tab or resume after expiry. Presence is transient, separate from agent activity and cleared on server restart.

## Nucleus on an owned machine

On a [network](network.md), **Live collaborators** in Nucleus connects only tabs looking at the same machine’s workspace, locally or through the same-owner tunnel. Sharing is opt-in for each visit and stops when you leave Nucleus. These tabs use that machine’s solo identity; the short tab labels distinguish them. This control does not share the workspace with another owner.

There is a separate **Live** bar on a [shared agent’s Orbit](network.md#shared-orbit). Readers of that agent can see one another there and in Chat, without access to the workspace. Use **Pause presence** on that bar to hide from the agent’s readers; the workspace checkbox above does not change it.
