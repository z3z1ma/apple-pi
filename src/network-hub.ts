// Separate entry point: the relay never loads the development host, model runtime,
// browser, profile, SQLite workspace or any user startup hooks.
import { readNetworkConfig, serveHub } from "./network-transport.ts";
import { readPort } from "./startup-config.ts";

const [command, file, ...rest] = process.argv.slice(2);
if (command !== "hub" || !file || rest.length) throw new Error("Usage: apple-pi hub <config-path>");
const config = readNetworkConfig(file);
if (config.kind !== "hub") throw new Error("Expected a hub configuration, not a peer.");
const hub = await serveHub(config, readPort(process.env.PORT ?? "5740"));
console.log(`Apple Pi network relay: ${hub.url}`);
const stop = () => void hub.close().then(() => process.exit(0));
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
