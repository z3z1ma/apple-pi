# Show me in the same browser

Watch an agent reproduce a UI bug, take over the same page to demonstrate the missing step, then give it back. Compare the two shared frames in the task. This checkout example adds **no host operation, service, debugging port or access to an existing browser**. The window opens on the machine running the agent, not on a remote viewer's machine.

Use only a trusted, disposable local test app and synthetic data. **No secrets, personal sites, production data or sign-in.** This is a demonstration handoff, not a private terminal interval or a security boundary against another local process. Get consent before opening a window on somebody's desktop.

## Try it

Use Node 26, the checkout with dev dependencies installed, a graphical desktop and Google Chrome. In an Apple Pi agent's `terminal`, set `TASK` to the absolute path returned by `task_create` for a **fresh open task**. Have a local test app running. For a small throwaway target you can instead run this in a separate terminal; stop it with Ctrl+C afterwards:

```sh
node -e 'require("node:http").createServer((_,r)=>r.end(`<button style="width:180px;height:100px" onclick="this.textContent=++n">Count</button><script>let n=0</script>`)).listen(4173,"127.0.0.1")'
```

In the agent terminal, from the checkout:

```sh
mkdir -p "$TASK/instruments"
cp -n examples/shared-browser/browser-review.html "$TASK/instruments/"
node examples/shared-browser/session.ts http://127.0.0.1:4173/ "$TASK"
```

1. **Agent:** Wait for `Terminal in control`. Send one line at a time, ending in a newline. Replace `a1b2c3d4` with the printed prefix: `a1b2c3d4 read`, then `a1b2c3d4 click 40 40`, then `a1b2c3d4 save`. Wait for the result after each. Ask the person to show the next step.
2. **Person:** In the separate **Shared browser** window, check the origin and select **Take control**. This is not the terminal's own Take control button. Wait for **You control this page**. Click the counter twice. **Freeze frame** stops the preview, not the app. Inspect it, then choose **Share frozen frame with task** to save exactly that JPEG, or **Resume live** to discard it. Closing the window ends the session without handing back.
3. **Person:** Choose **Give control back** only when ready to expose the page and its state. Notify the agent in chat; this script doesn't wake it. **Agent:** use the new prefix for `read`. The counter now reads 3. A stale prefix, concurrent command or terminal action during takeover is refused, not queued. An action already in progress can finish before takeover; retry only after checking the result.
4. In the task's **Browser Review** view, pick a frame and a comparison frame. Slide between them, or switch to **Side by side** to mark a region for review. The view reads task files only. Selecting a new frame is manual so incoming captures don't displace a review.

## Controls and record

- `read` returns up to 4,000 characters of the accessibility snapshot. `click X Y` uses viewport pixels (1024 × 640). `scroll N` scrolls vertically; `text TEXT` inserts up to 500 characters into focus; `key KEY` supports Enter, Escape, Tab, Backspace, Space and arrow keys. `save` writes the terminal's current frame. No arbitrary script, URL or path command. Use Ctrl+D on an empty terminal line or close the local window to finish. Closing a task alone doesn't stop the terminal.
- The window shows periodically refreshed screenshots, not a video stream. Click the image to focus it and type or scroll. Shift+Tab leaves the image. No clipboard bridge, complex key chords, drag gestures or accurate timing. Fast input can lag or be skipped. The app can change between preview and click.
- Treat the terminal, its commands and results as recorded. The helper sends no local-window keystrokes or live images to the terminal. It logs handoffs and explicit screenshot references. The app and its server can still observe or store input, and **everything left on the page can become visible to the agent on return**. Never use this to handle credentials.
- Each share creates a new `.jpg` and `.json` sidecar (save time, input channel, SHA-256) in `browser-shots/` inside the task. The printed `file:…@sha256:…` pins the original bytes; the viewer reads current files. These are ordinary editable files, not signed attestations. The channel is not an authenticated person's identity. Keep the files to retain the review. Removing them doesn't erase copies, terminal history or messages. Use a fresh task for another session.
- The helper starts two temporary Chrome instances with separate profiles: a headless target and a local control window. It intercepts target HTTP requests for one literal `http://127.0.0.1:PORT` origin, refuses redirects, blocks service workers and WebSockets, closes popups and doesn't accept downloads. This can break dev servers, hot reload and external assets. It is **not** an OS network sandbox, doesn't constrain the app server, and doesn't verify what service occupies that port. Never point it at Apple Pi itself, a proxy or a sensitive local service. Do not navigate the controller window. Use a dedicated test account or VM if appropriate.

Run `npm run build` and `node --test test/shared-browser.test.ts` to exercise loopback restrictions, the interactive handoff, exact-frame capture and native task comparison with headless Chrome. The tests don't open a visible desktop window or exercise OS-level isolation.
