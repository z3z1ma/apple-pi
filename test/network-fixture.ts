import type { TestContext } from "node:test";
import { serveHub } from "./relay.ts";
import {
  launchBrowser,
  say,
  scriptedProvider,
  send,
  serve,
  settled,
  startHost,
  tempDir,
  type Step,
} from "./harness.ts";

const laptop = { id: "laptop", owner: "alex", host: "book", user: "alex", token: "x".repeat(48) };
const devbox = { id: "devbox", owner: "alex", host: "work", user: "dev", token: "y".repeat(48) };
export const other = { id: "other", owner: "sam", host: "work", user: "sam", token: "z".repeat(48) };

export async function network(t: TestContext, extra: { local?: Step[]; remote?: Step[]; followUp?: Step } = {}) {
  const hub = await serveHub({ kind: "hub", peers: [laptop, devbox, other] }, 0);
  t.after(() => hub.close());
  const browser = await launchBrowser();
  async function join(peer: typeof laptop, scripts: Record<string, Step[]>) {
    const { faux, requests } = scriptedProvider(scripts);
    const host = await startHost(tempDir("network-state-"), tempDir("network-work-"), faux, {
      kind: "peer",
      url: hub.url,
      ...peer,
    });
    const server = await serve(host, 0, () => {});
    async function open() {
      const page = await browser.newPage();
      page.setDefaultTimeout(15000);
      await page.goto(server.launch());
      // The launch fragment is cleared before the async session exchange.
      // Don't let an immediate deep link abort it and open a signed-out tab.
      await page.waitForFunction(() => !!sessionStorage.getItem("apple-pi-token"));
      return page;
    }
    return { host, open, requests };
  }
  const local = await join(laptop, { Mira: [say("Laptop record"), ...(extra.local ?? [])] });
  const remote = await join(devbox, {
    Mira: [say("Devbox record"), extra.followUp ?? say("Follow-up received"), ...(extra.remote ?? [])],
    Lyra: [say("Started on devbox")],
  });
  await send(remote.host, "Mira", "Initial question");
  await settled(remote.host);
  const id = remote.host.state().trajectories.find((a) => a.name === "Mira")!.id;
  const page = await local.open();
  const frame = page.frameLocator('iframe[title="Workspace on devbox"]');
  const row = `[data-address="devbox/${id}"]`;
  await page.locator(row).waitFor();
  return { local, remote, page, frame, row, join, id };
}
