// Real host and operations, fictional people and assumptions. No credentials or model traffic.
import { join } from "node:path";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import { launchBrowser, serve, startHost, tempDir } from "./harness.ts";

const faux = fauxProvider();
faux.setResponses(
  Array.from({ length: 50 }, () => () => fauxAssistantMessage("This is a scripted demo. Nothing will be deployed.")),
);
const host = await startHost(tempDir("decision-demo-state-"), tempDir("decision-demo-work-"), faux);
const path = join(import.meta.dirname, "../examples/decisions/rollout/decision.json");
await host.call(null, "task_create", { title: "Search rollout · scripted demo" });
for (const name of ["Mira", "Oren", "Iris"]) {
  if (name !== "Mira") await host.call(null, "spawn", { name, message: "" });
  await host.call(name, "task_join", { task: 1 });
}
await host.call("Mira", "elicit", { path });
const destination = { to: ["decision:1"], revision: 1 };
await host.call("Oren", "send", {
  ...destination,
  message:
    "Start with a canary. At 12,000 searches per hour this exposes 2,400 searches before the first review. Check error rates while the whole team is online.",
  answer: { percent: 5, hours: 4 },
});
await host.call("Iris", "send", {
  ...destination,
  message:
    "Four hours can catch outages, but misses the evening audience. I’d sample a full day before judging relevance.",
  answer: { percent: 25, hours: 24 },
  replyTo: 1,
});
await host.call("Mira", "send", {
  ...destination,
  message:
    "We can cover a full day at a smaller share. That gives us 28,800 searches and a smaller downside if relevance drops.",
  answer: { percent: 10, hours: 24 },
});
const server = await serve(host, 0, () => void stop());
const launch = () => server.launchAt("/decisions/1");
async function stop() {
  await host.stop();
  await server.close();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
if (process.argv.includes("--capture")) {
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1380, height: 1000 } });
  await page.goto(launch());
  await page.locator(".decision-studio iframe").contentFrame().getByText("Propose settings").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: "decision-demo.png", animations: "disabled" });
  await browser.close();
  await stop();
}
console.log(
  "Scripted decision · open the link to explore. Press Enter for a fresh link. Ctrl-C stops the temporary host.",
);
console.log(launch());
process.stdin.on("data", () => console.log(launch()));
