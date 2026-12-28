# API Explorer

Open **API Explorer** from the App library. It asks `applePi.api.list()` for the host’s reads and runs `decisionHistory({ limit: 5 })`. Expand the response, add **status → pending**, then **Run**. **Copy JS** copies the call with your parameter values, not the response. Paste it into an async function or `<script type="module">` in an Apple Pi HTML app.

Press `/` to find a read by name, route or description. Use ↑/↓ and Enter to choose, then ⌘/Ctrl + Enter to run or stop. Arrays use JSON, such as `[4, 7]`.

The explorer makes only workspace reads. Results may contain private data. Streams and files show only the first chunk (up to 4 KiB of text or 256 bytes in hex), then close. No setup, scripts on disk or external services are required.
