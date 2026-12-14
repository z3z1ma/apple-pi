# Experimental Apple Pi desktop shell (macOS)

The desktop app uses Tauri 2 and the operating system's WKWebView. It runs the same React host UI and the same workspace runtime as the CLI, in a child executable compiled with Bun. It does not expose Tauri shell, filesystem, or other privileged JavaScript commands.

## Build from a checkout

Prerequisites: a supported Node version for the checkout installation, Bun >= 1.4.5, Rust >= 1.92 (native host toolchain), Xcode command line tools, and npm/npx (the script invokes the pinned Tauri CLI 2.13.0). Install the repository dependencies first. Then run:

```sh runnable
src-tauri/build-desktop.sh
```

Set `BUN=/absolute/path/to/bun` if your newer Bun is not on PATH. The build script compiles `dist/native/apple-pi`, stages it at `src-tauri/binaries/apple-pi-<rust-host-triple>`, and invokes Tauri's macOS application bundler. Look for `src-tauri/target/<rust-host-triple>/release/bundle/macos/Apple Pi.app`. This is a local unsigned or locally ad-hoc-signed development build, not a distributed installer. Only native macOS builds are configured; other platforms and cross-builds have not been verified.

Launch the app and select a workspace directory. Alternatively, after building, run directly from a shell:

```sh runnable
"src-tauri/target/$(rustc -vV | sed -n 's/^host: //p')/release/bundle/macos/Apple Pi.app/Contents/MacOS/apple-pi-desktop" /path/to/workspace
```

The child uses the selected directory as its working directory and retains the CLI's workspace and model settings. After workspace selection, the window appears immediately. For a Finder/Dock launch, the app asks the user's login shell for its exported `PATH` **once**, without a terminal or prompt. No package manager or installation directory is assumed. This lets agents, services and view commands find developer tools without changing the Bash language they run in.

Only `PATH` crosses back from that shell, not aliases, functions or credentials. Put tool paths in noninteractive login configuration, not solely in an interactive prompt hook. An unavailable shell, invalid result (including relative or empty path entries), or a lookup taking over three seconds leaves the launch environment unchanged. A terminal invocation of the executable above keeps the caller's `PATH`. Launch from a terminal if you need other shell-exported environment variables. Restart the app after changing your tool path.

## Workspace zoom

Use Command+Plus (or Command+Equals) and Command+Minus to zoom the entire workspace, including text and controls. Command+0 restores actual size. The same actions appear in the native View menu and use the webview’s page zoom, not a change to record content. In the browser-host version, use the browser’s normal zoom shortcuts.

## Desktop behavior

- Drag agents in the rail to reorder them or open a split, and drop files into the composer. Click a file attachment in a record to save it in Downloads. An existing name gets a numbered suffix. Web links in either pane open in the default browser.
- **Machine → + → Open browser** opens a [shared Chrome tab](browser-tabs.md). The desktop webview remains incognito. Chrome runs separately using its own persistent Apple Pi profile, so tabs and site data survive a relaunch.
- Appearance, sound, layout, rail order and folds, floating composer position, read marks, archive and snooze choices survive a relaunch. The desktop host saves these in `desktop-preferences.json` in the workspace state directory. This is not a copy of browser storage: it excludes tokens, drafts and navigation history.
- Enable notifications in Settings to request macOS permission in the bundled app. When the app is in the background, new items needing attention can trigger a generic banner without workspace text. Clicking it brings the app forward and opens the item if it is still pending in that session. Manage permission in macOS System Settings → Notifications.

## Global shortcut (macOS 11 or later)

In Settings, enable **Open Needs you from any app**. With Apple Pi running, press **Control+Command+J** from another app. The desktop window temporarily shrinks to show the same Needs you queue, not a second session. Press **Esc** or click **Close** to restore the window and switch back. Opening a conversation or moving an answer to the composer keeps Apple Pi in front. Switching away manually cancels the automatic return. An existing dialog takes priority, and a full-screen window keeps its size.

The shortcut is off by default. The desktop app saves the choice in macOS user defaults, not in a workspace or browser. It registers one shortcut with macOS, without monitoring other keystrokes. If another app reserves it, release the shortcut there and retry in Settings. Uncheck it to release it without quitting.

## App icon

The desktop icon uses the circled Pi glyph from the browser host bar (`src/ui/shell.tsx`) on a rounded tile in the UI’s dark palette. To regenerate the checked-in Tauri PNG and macOS ICNS after editing `src-tauri/icons/icon.svg`, run `sh src-tauri/icons/generate.sh` on macOS. This uses the system `sips` and `iconutil` tools.

## Host ownership and security

The bundled sidecar is resolved relative to the shell executable, not looked up on PATH. If the selected profile is idle, the child starts the host on numeric loopback on an OS-selected ephemeral port. Otherwise it requests a view from the live owner on that owner’s loopback port. The selected folder seeds the view, not a new state directory. Desktop supports solo sign-in only. It publishes the single-use launch code over private stdout, not command-line arguments or logs. While starting, the window displays a bundled, script-free status page. The shell validates the launch URL, then navigates that same window to the React application and allows only that exact host origin. The host's normal bearer identity and origin checks remain in force. The webview uses an incognito session, grants no Tauri IPC capabilities, and blocks navigation to other origins and all new windows. HTTP and HTTPS links that request a new window (such as links in messages and task references) open in the system default browser instead, provided they point outside the running workspace origin. Other URL schemes are not handed off to the operating system, and no new webview is created.

Closing the app closes the child's stdin pipe. The original owning sidecar interprets EOF as a request for the same graceful host shutdown used by the CLI. A sidecar attached to an existing host exits without stopping it; it also exits if it loses the owner connection. If shutdown does not complete within 15 seconds the shell kills and reaps the child; this is a last resort, not a guarantee of clean workspace shutdown. A shell crash also closes its pipe and requests shutdown. The desktop shell is not a process sandbox for the host or its tools.

Custom HTML views run in both clients. They can use inline scripts, embedded images, fonts, audio and video, and the `applePi` view kit. These frames have an opaque origin, not the workspace page’s DOM, token or persistent storage. Content Security Policy blocks direct fetches and remote resources. Treat network isolation as best effort: WebKit may not enforce `Connection-Allowlist` for WebRTC or speculative requests. Open views from trusted authors; owner-authorized view commands run on the host, outside the frame sandbox.

The bundled app also provides a narrow WebKit notification handler on macOS 11 and later. It accepts permission checks, permission requests and notification IDs only from the verified main workspace page, not from frames.

## Verification status

For browser-level regression checks with Playwright WebKit installed, build the UI and run:

```sh runnable
npm run build
APPLE_PI_TEST_WEBKIT=1 node --test test/side-views.test.ts test/web-links-browser.test.ts test/rail.test.ts test/attachment-browser.test.ts test/quick-panel.test.ts
```

The shortcut test substitutes a WebKit message handler. To check native activation in a bundled app, enable the shortcut, switch to TextEdit, open the queue, type a draft, press Esc and verify TextEdit receives focus. Reopen to check the draft, then disable the shortcut and verify it no longer brings Apple Pi forward.

The automated tests exercise the web engine, not native drag interception, system permissions, downloads to disk through Wry or the macOS opener.

On arm64 macOS, `cargo check`, the loopback launch URL parser unit test, and Tauri's debug `.app` bundling passed. The final debug bundle was approximately 171 MiB. A GUI smoke test used a fresh temporary HOME/workspace and a stub model key: WKWebView loaded the authenticated React Floor, displayed the live host and correct workspace path, and closing the native window caused the host to log its graceful stop. Both processes exited, with the shell returning status 0. No provider inference was performed.

These checks do not establish production SQLite/PTY compatibility, full feature parity, or signing/notarization. In particular, Bun's SQLite compatibility still has an outstanding closed-WAL regression; see [native CLI verification](native-cli.md). Do not rely on the desktop build for important workspace data until runtime validation is complete.

## Troubleshooting and fallback

The initial status page is only a waiting indication, not a working session. Startup errors or failure to receive the sidecar's readiness within 60 seconds cause the shell to report failure and exit. If it cannot start, launch from the terminal using the command above: the child inherits stderr, so model/auth or workspace errors can be seen there. Check the [shared CLI configuration](cli-reference.md) and confirm your selected folder is available and the profile is writable and local. Finder/Dock launch imports only PATH, not credentials; terminal launch preserves your shell environment.

If Bun/runtime behavior is suspect, stop the desktop app and run the normal Node browser-host CLI from the same workspace with [CLI reference](cli-reference.md) settings (use a separate `APPLE_PI_STATE_DIR` if investigating runtime compatibility). Prefer Node for important data; the desktop packaging smoke does not validate provider inference or all SQLite behavior.
