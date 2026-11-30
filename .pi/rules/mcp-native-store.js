const file = event.path?.replace(/\\/g, "/") ?? "";
if (!/apps\/agent-workplace\/src\/backend\/integrations\/(?:mcp-auth|mcp-connector|pi-mcp)\.ts$/.test(file)) return;
if (/\b(?:writeFile(?:Sync)?|mkdirSync|renameSync|createHash)\b|["']proper-lockfile["']/.test(event.content ?? "")) {
	return "Reuse Pi's native MCP credential store, parser and locks; do not write or reconstruct the shared auth file here.";
}
