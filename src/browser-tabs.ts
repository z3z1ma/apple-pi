import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { BrowserEvent, BrowserSession } from "./browser-contract.ts";
import { Chrome, type ChromePage } from "./browser-chrome.ts";
import { localBrowsers } from "./browser-local.ts";
import { browserURL } from "./browser-navigation.ts";
import { BrowserTab, type TabDetails } from "./browser-tab.ts";

const savedTabs = z.array(z.object({ id: z.uuid(), title: z.string(), url: z.string(), opened_by: z.string() }));
function viewKey(session: BrowserSession, view: unknown) {
  if (typeof view !== "string" || !/^[a-zA-Z0-9_-]{1,128}$/.test(view)) throw new Error("Missing browser view.");
  return `${session.sessionId}:${view}`;
}

function details(opened_by: string, url = "about:blank"): TabDetails {
  return { id: randomUUID(), opened_by, url, title: "" };
}

// Keep Chrome data and the tab manifest in the machine profile, not in the shared workspace or portable checkpoint.
export function createBrowsers(stateDir: string, changed: () => void, acting: (agent: string) => { id: string }) {
  const local = localBrowsers();
  const dir = join(stateDir, "browser");
  const manifest = join(dir, "tabs.json");
  const tabs = new Map<string, BrowserTab>();
  let stopping = false;
  let dirty: NodeJS.Timeout | undefined;
  let invalid = false;
  function flush() {
    clearTimeout(dirty);
    dirty = undefined;
    if (invalid) return;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const next = join(dir, `.tabs-${randomUUID()}`);
      writeFileSync(next, JSON.stringify([...tabs.values()].map((t) => t.details)), { mode: 0o600, flag: "wx" });
      renameSync(next, manifest);
    } catch (error) {
      console.error("Unable to save browser tabs:", error);
    }
  }
  // A page can rewrite its URL on every scroll event. Viewers already have the
  // latest status; limit full host rebuilds across all tabs, not manifest saves.
  let cooldown: NodeJS.Timeout | undefined;
  let pending = false;
  function publishMetadata() {
    cooldown = setTimeout(() => {
      cooldown = undefined;
      if (pending) publishMetadata();
    }, 200);
    pending = false;
    changed();
  }
  function update(kind?: "metadata") {
    if (stopping) return;
    dirty ??= setTimeout(flush, 150);
    if (kind === "metadata") {
      if (cooldown) pending = true;
      else publishMetadata();
      return;
    }
    // Opening, closing or handing off a tab also publishes all current URLs.
    pending = false;
    changed();
  }
  function forget(tab: BrowserTab) {
    if (stopping || !tabs.delete(tab.details.id)) return;
    tab.disconnect(true);
    update();
  }
  const find = (page: ChromePage) => [...tabs.values()].find((tab) => tab.page === page);
  const chrome = new Chrome(join(dir, "profile"), {
    popup(page) {
      if (stopping) return;
      register(details("human")).bind(page);
      update();
    },
    closed(page) {
      const tab = find(page);
      if (tab) forget(tab);
    },
    changed(page, title, url) {
      const tab = find(page);
      if (!tab || !url) return;
      const address = /^https?:\/\//i.test(url) && url.length <= 16384 ? url : "about:blank";
      tab.update(title.slice(0, 512), address);
    },
    crashed() {
      for (const tab of tabs.values()) tab.disconnect(false);
      pending = false;
      changed();
    },
  });
  function register(item: TabDetails) {
    const tab = new BrowserTab(item, update, () => chrome.open());
    tabs.set(item.id, tab);
    return tab;
  }
  if (existsSync(manifest)) {
    try {
      savedTabs.parse(JSON.parse(readFileSync(manifest, "utf8"))).forEach(register);
    } catch {
      invalid = true;
    }
  }
  function requireTab(id: string) {
    const tab = tabs.get(id);
    if (!tab || stopping) throw Object.assign(new Error("Browser tab is no longer open."), { status: 404 });
    return tab;
  }
  function resolve(id: unknown, ids: string[]) {
    if (id !== undefined && (typeof id !== "string" || !id)) throw new Error("Invalid tab ID.");
    const matches = ids.filter((key) => id === undefined || key.startsWith(id));
    if (matches.length !== 1) throw new Error("Specify a unique open tab ID. Run apple-pi-browser list.");
    return matches[0]!;
  }
  async function open(by: string, url?: unknown, agent?: string) {
    if (stopping) throw new Error("Host stopping.");
    if (invalid)
      throw new Error(
        `Cannot read ${manifest}. Repair or move it aside and restart the host. Chrome data has not been erased.`,
      );
    const tab = register(details(by, url === undefined ? "about:blank" : browserURL(url)));
    try {
      await tab.ready();
      if (agent && acting(by).id === agent && !tab.info().driver) tab.assign({ key: `agent:${agent}`, name: by });
    } catch (error) {
      if (!tab.page) forget(tab);
      else update();
      throw error;
    }
    update();
    return { id: tab.details.id };
  }
  async function close(tab: BrowserTab) {
    await tab.page?.close();
    forget(tab);
  }
  const list = () => [...tabs.values()].map((t) => t.info());
  return {
    list,
    local,
    open: () => open("human"),
    attach(id: string, session: BrowserSession, view: unknown, send: (event: BrowserEvent) => void) {
      return requireTab(id).attach(viewKey(session, view), send);
    },
    async action(id: string, session: BrowserSession, action: string, body: Record<string, any>) {
      const tab = requireTab(id);
      if (action === "close") {
        await close(tab);
        return {};
      }
      const driver = { key: viewKey(session, body.view), name: session.person.name };
      if (action === "handoff") {
        const { agent, name } = body;
        if (typeof name !== "string" || typeof agent !== "string" || acting(name).id !== agent)
          throw new Error("Agent identity changed.");
        return tab.handoff(driver.key, { key: `agent:${agent}`, name });
      }
      return tab.human(driver, action, body);
    },
    async agent(name: string, body: Record<string, any>) {
      const agent = acting(name).id;
      const check = () => {
        if (acting(name).id !== agent) throw new Error("Agent identity changed.");
      };
      const shared = local.list(agent, name);
      if (body.action === "list") return { tabs: [...list(), ...shared] };
      if (body.action === "open" && body.id === undefined)
        return local.native() ? local.open(agent, name, body.url) : open(name, body.url, agent);
      const id = resolve(body.id, [...tabs.keys(), ...shared.map((tab) => tab.id)]);
      if (id.startsWith("native-")) return local.run(agent, id, body);
      const tab = requireTab(id);
      return tab.agent({ key: `agent:${agent}`, name }, body, check, () => close(tab));
    },
    async stop() {
      stopping = true;
      local.stop();
      clearTimeout(cooldown);
      if (dirty) flush();
      for (const tab of tabs.values()) tab.disconnect(true);
      await chrome.stop();
    },
  };
}
