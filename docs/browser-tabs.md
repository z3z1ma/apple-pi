# Browse with an agent

Choose **Machine → + → Open browser**. Shift-click **Open browser** to put it beside your conversation. You can also use **New browser** in the command palette or the split picker. Existing tabs appear alongside terminals under the person or agent that opened them. On a machine you own over the network, the browser runs on that machine: `localhost` refers to that host.

Install Google Chrome or Chromium on the host. For a nonstandard installation, set `APPLE_PI_CHROME_PATH` to the absolute path of the executable before starting Apple Pi. This works in both the web workspace and the macOS desktop app. No extension, debugging port or separate browser automation installation is needed.

## Hand over the same page

1. Enter an address, for example `localhost:5173`. Navigating or clicking takes control of a free tab. To interrupt another driver, choose **Take control**. Only one driver can send input at a time.
2. Click the page to type. Use **Shift+Esc** to leave page input. The driver's pane sets the shared viewport size; other viewers see the same page scaled to fit.
3. Choose **Release control** and ask an agent to continue, for example: “In the checkout tab, inspect the shipping options and tell me why express is disabled. Don't place an order.” The agent uses [apple-pi-browser in Bash](browser-agent.md), not a new model tool. To disambiguate tabs, give it the ID shown in the command palette or the tab title's tooltip.
4. Watch the changes live. You can take over again without opening a fresh page. Agent control also expires after 30 seconds without another driving action. Handoff prevents new input from the prior driver; it doesn't undo an action already sent.

**Control isn't private.** Unlike a terminal's private interval, the shared browser remains visible to other host owners and inspectable by agents even while you drive. All tabs, including those from different projects on the same Apple Pi host, share one dedicated Chrome profile. Only sign in to accounts you intend to share. Never use your everyday Chrome profile or paste a private Apple Pi launch link here. Named members cannot directly open or drive the browser, but can see agent records, including any page details or screenshots that agents put there.

## What persists

- **Hide** or switch away to leave the live tab in Machine. Disconnecting a human view releases its control. **Close tab** closes that page for everyone, not the profile. **Stop all** holds agents but doesn't close tabs.
- When the host exits normally, Chrome shuts down with it. On the next launch, Machine lists the same open tabs. Each reloads its saved web address when first used; a previous driver's control does not resume. Unsaved form contents, page scripts, scroll position and back/forward history aren't restored by Apple Pi.
- Chrome manages cookies and site storage under `<state directory>/browser/profile`. Apple Pi keeps open tab IDs, titles and URLs in `browser/tabs.json`. These are local to this host profile, separate from desktop preferences and not part of a portable workspace checkpoint. Protect the state directory. Sites can expire or revoke their own sessions.

The pane shows the web page, not all of Chrome's native UI. Browser extensions, native file pickers and audio aren't streamed. JavaScript dialogs are dismissed automatically; leaving a page can discard unsaved edits. The address bar accepts HTTP and HTTPS addresses, not arbitrary JavaScript or local files. Page content is untrusted, even when an agent can read it.
