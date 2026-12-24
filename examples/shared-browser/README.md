# Hand off a local test page

An agent drives a disposable page from a terminal. A person can take over the same page, demonstrate a step and share a screenshot for review. This uses two temporary Chrome profiles, **not** Apple Pi’s built-in browser or an existing sign-in.

Use a trusted local test app and synthetic data only. Never point this at Apple Pi itself, enter secrets or sign in. The app can record input, the terminal is recorded and returning control exposes the page’s state. The helper blocks cross-origin HTTP requests, redirects, WebSockets and service workers; it is not a network sandbox.

## Try it

Use Node 26+, checkout dependencies and Google Chrome. Ask before opening a window: it appears on the machine running the terminal. From the checkout, start this counter in a separate shell:

```sh
node -e 'require("node:http").createServer((_,r)=>r.end(`<button style="width:180px;height:100px" onclick="this.textContent=++n">Count</button><script>let n=0</script>`)).listen(4173,"127.0.0.1")'
```

In an agent’s `terminal`, set `TASK` to the absolute directory of a fresh open task, then run:

```sh
mkdir -p "${TASK:?}/instruments"
cp -n examples/shared-browser/browser-review.html "$TASK/instruments/"
node examples/shared-browser/session.ts http://127.0.0.1:4173/ "$TASK"
```

1. **Terminal:** Replace `PREFIX` with the printed prefix. Send `PREFIX click 40 40`, then `PREFIX save`, one line at a time. Wait for each result.
2. **Local window:** Choose **Take control**, wait for confirmation, click the counter twice, then **Freeze frame**. The app keeps running. Inspect the image and choose **Share frozen frame with task**. Terminal commands are blocked while you have control.
3. **Return:** Choose **Give control back** and tell the agent in chat. With the new prefix, `PREFIX read` should show a button labeled `3`. The old prefix no longer works.
4. **Review:** In the task’s Browser Review view, pick the two frames to compare. Each save writes a JPEG and JSON metadata under `browser-shots/` and prints a revision-pinned file reference. The view reads the current files.

Close the window or send EOF to end the session. Stop the counter with Ctrl+C. Use a fresh task for another session.
