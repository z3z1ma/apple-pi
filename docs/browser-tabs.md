# Browse with an agent

Choose **Machine → + → Open browser** in the web UI. Shift-click to put it beside your conversation. In the command palette or split picker choose **New browser**. For the [native desktop app](desktop.md#local-browser), the same action opens an embedded browser instead. The rest of this guide describes shared Chrome. Existing tabs appear alongside terminals under the person or agent that opened them. On a machine you own over the network, the browser runs on that machine: `localhost` refers to that host.

Install Google Chrome or Chromium on the host. For a nonstandard installation, set `APPLE_PI_CHROME_PATH` to the absolute path of the executable before starting Apple Pi. The desktop browser does not need this installation. No extension, debugging port or separate browser automation installation is needed.

## Where Chrome runs

With Apple Pi running locally on your Mac, the shared browser runs on that Mac, even when you open the workspace in Safari. No VM, extension or desktop app is required. Apple Pi starts a separate **headed** Chrome process on the first tab, using a private control pipe and one minimized background window for ordinary tabs. It does not attach to your personal browser or inherit its logins. The separate Chrome icon or minimize animation can be visible. A site opening a popup can briefly bring Chrome forward; Apple Pi parks the window again and lists the popup as a tab. Native prompts may still need attention. Sites can still detect automation, request verification or refuse access.

On Linux with no X11 or Wayland session, install Xvfb alongside Chrome (for example, `sudo apt install xvfb` on Ubuntu). Apple Pi starts its own virtual display on demand with a private authorization cookie and no TCP listener, then stops it with Chrome. Use a regular user account with a supported, sandboxed Chrome installation. No virtual desktop viewer or forwarded port is needed. If the display or Chrome fails to start, fix the host setup and retry; there is no silent switch to headless mode.

## Hand over the same page

1. Enter an address, for example `localhost:5173`, or start with `?` to search DuckDuckGo. Navigating or clicking takes control of a free tab. To interrupt another driver, choose **Take control**. Only one driver can send input at a time.
2. Click the page to type. Use **Shift+Esc** to leave page input. On touch screens use the keyboard button to type. The driver's pane sets the shared viewport size; other viewers see the same page scaled to fit.
3. While driving, choose an agent from **Give control** to reserve the tab for it, or **Release control** to let any driver claim it. Ask the agent to continue, for example: “In the checkout tab, inspect the shipping options and tell me why express is disabled. Don't place an order.” The agent uses [apple-pi-browser in Bash](browser-agent.md), not a new model tool. To disambiguate tabs, give it the ID shown in the command palette or the tab title's tooltip.
4. Watch the changes live. You can take over again without opening a fresh page. Agent control also expires after 30 seconds without another driving action. Handoff prevents new input from the prior driver; it doesn't undo an action already sent.

**Control isn't private.** Unlike a terminal's private interval, the shared browser remains visible to other host owners and inspectable by agents even while you drive. All tabs, including those from different projects on the same Apple Pi host, share one dedicated Chrome profile. Only sign in to accounts you intend to share. Never use your everyday Chrome profile or paste a private Apple Pi launch link here. Named members cannot directly open or drive the browser, but can see agent records, including any page details or screenshots that agents put there.

## What persists

- **Hide** or switch away to leave the live tab in Machine. Disconnecting a human view releases its control. **Close tab** closes that page for everyone, not the profile. **Stop all** holds agents but doesn't close tabs.
- When the host exits normally, Chrome shuts down with it. On the next launch, Machine lists the same open tabs. Each reloads its saved web address when first used; a previous driver's control does not resume. Unsaved form contents, page scripts, scroll position and back/forward history aren't restored by Apple Pi.
- Chrome manages cookies and site storage under `<state directory>/browser/profile`. Apple Pi keeps open tab IDs, titles and URLs in `browser/tabs.json`. These are local to this host profile, separate from desktop preferences and not part of a portable workspace checkpoint. Protect the state directory. Sites can expire or revoke their own sessions.

The web client displays the host browser’s live page, not a local iframe. Direct viewers receive binary JPEG frames with a device-density and pixel budget; network workspace tunnels use the compatible JSON stream. Image quality, scrolling and input latency depend on the connection. The pane shows the web page, not all of Chrome's native UI. Browser extensions, native file pickers and audio aren't streamed. JavaScript dialogs are dismissed automatically; leaving a page can discard unsaved edits. The address bar accepts HTTP and HTTPS addresses, not arbitrary JavaScript or local files. Page content is untrusted, even when an agent can read it.
