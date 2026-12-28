# App library

In **Instruments → App library**, select a preview to see what the app does and what it will put in the shared home. A host owner can add and remove bundled apps. Browsing doesn’t run them. **Open** goes through the same source review and trust controls as any other HTML instrument.

| App | Try it | Requirements |
| --- | --- | --- |
| [Data diff](data-diff/) | Match two snapshots by service name instead of position. Inspect the field that changed from a string to a number. | Runs in the page. The bundled version doesn’t store or send your inputs. |
| [GitHub Reviews](github-reviews/) | In Demo, find the pull request that changed after your review and snooze it. | Node.js 26+ on the host PATH. Snapshot and Live also use the host’s authenticated `gh` and share private metadata. Live starts a polling service. |

## What gets added

An app is a copy, not a link to the checkout. Apple Pi won’t install over an existing instrument, script directory or service, or adopt a manual install. It keeps a receipt in the instrument history database. Host upgrades don’t replace your copy. If the bundled version changes, the library will say so. To update, remove and add the page again, or restore Reviews from its saved data.

Use **Remove** in the library. A local edit blocks removal: copy or move it aside first. With a modified page or script you can still stop an unchanged polling service. Never move a service to another visible executable name in `services/`: it would run there, too. After an interrupted change, refresh the library. Remove an incomplete installation before trying again. Erasing Reviews data is a separate action; it doesn't remove host history, revoke credentials or stop agents.

## Adding a page to this repository

Most instruments don’t need to be bundled. To make a shared tool for your own host, put it directly in the shared `instruments/` directory.

For a bundled, self-contained page, put the HTML and a real, synthetic-data `preview.webp` (850 × 500) in `apps/<id>/`. Give it a unique, stable filename. Add the page and preview paths to `files` in [package.json](../package.json) and describe the app in the [catalog](../src/core/app-library.ts). No installer or tool definition is needed. Don’t bundle credentials, personal data or live configuration. For a tool with side effects, explicitly design setup, consent, stopping and recovery; the library never runs an installer supplied by a workspace file.
