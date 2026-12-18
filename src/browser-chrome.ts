import { EventEmitter } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { chromeDisplay, ChromePipe } from "./browser-chrome-pipe.ts";

export type ChromePage = {
  send: (method: string, params?: Record<string, unknown>) => Promise<any>;
  on: (method: string, handler: (data: any) => void) => () => void;
  close: () => Promise<void>;
};
type Events = {
  popup: (page: ChromePage) => void;
  closed: (page: ChromePage) => void;
  changed: (page: ChromePage, title: string, url: string) => void;
  crashed: () => void;
};
type Target = { targetId: string; title: string; url: string; openerId?: string };
type Tab = { page: ChromePage; sessionId: string; title?: string; url?: string };

class Browser {
  private pipe: ChromePipe;
  private events: Events;
  private tabs = new Map<string, Tab>();
  private sessions = new Map<string, EventEmitter>();
  readonly ready: Promise<void>;
  private stopping = false;
  private refresh: ReturnType<typeof setInterval>;
  private polling = false;
  constructor(profileDir: string, events: Events, display: Awaited<ReturnType<typeof chromeDisplay>>) {
    this.events = events;
    this.pipe = new ChromePipe(
      profileDir,
      display,
      ({ sessionId, method, params }) => {
        if (this.stopping) return;
        if (sessionId) this.sessions.get(sessionId)?.emit(method, params);
        else this.targetEvent(method, params);
      },
      () => {
        this.stopping = true;
        clearInterval(this.refresh);
        events.crashed();
      },
    );
    // Chrome notifies navigation but not document.title changes, including titles set by
    // the initial HTML parser. One request covers all pages, independent of page scripts.
    this.refresh = setInterval(() => void this.refreshTitles(), 1000);
    this.ready = this.pipe
      .send("Target.setDiscoverTargets", { discover: true, filter: [{ type: "page" }] })
      .catch(async (error) => {
        await this.stop();
        throw error;
      });
  }
  private async refreshTitles() {
    if (this.polling || !this.tabs.size) return;
    this.polling = true;
    try {
      const result = await this.pipe.send("Target.getTargets", { filter: [{ type: "page" }] }).catch(() => null);
      if (result && !this.stopping) for (const info of result.targetInfos) this.changed(info);
    } finally {
      this.polling = false;
    }
  }
  private changed({ targetId, title, url }: Target) {
    const tab = this.tabs.get(targetId);
    if (!tab || (tab.title === title && tab.url === url)) return;
    tab.title = title;
    tab.url = url;
    this.events.changed(tab.page, title, url);
  }
  private targetEvent(method: string, params: any) {
    const info: Target = params.targetInfo;
    if (method === "Target.targetCreated" && info.openerId) {
      void this.popup(info.targetId).catch(() => this.close(info.targetId).catch(() => {}));
    } else if (method === "Target.targetInfoChanged") {
      this.changed(info);
    } else if (
      method === "Target.targetDestroyed" ||
      method === "Target.detachedFromTarget" ||
      method === "Target.targetCrashed"
    ) {
      const tab = this.tabs.get(params.targetId);
      if (!tab) return;
      this.tabs.delete(params.targetId);
      this.sessions.delete(tab.sessionId);
      this.pipe.rejectPending("Tab closed", tab.sessionId);
      this.events.closed(tab.page);
    }
  }
  private async popup(targetId: string) {
    const page = await this.attach(targetId);
    // Window managers vary; never discard a working page if minimization is unsupported.
    await this.park(targetId).catch(() => {});
    const { targetInfo } = await this.pipe.send("Target.getTargetInfo", { targetId });
    if (!this.tabs.has(targetId) || this.stopping) return;
    this.events.popup(page);
    this.events.changed(page, targetInfo.title, targetInfo.url);
  }
  private async close(targetId: string) {
    await this.pipe.send("Target.closeTarget", { targetId });
  }
  private async attach(targetId: string) {
    const { sessionId } = await this.pipe.send("Target.attachToTarget", { targetId, flatten: true });
    const emitter = new EventEmitter();
    const page: ChromePage = {
      send: (method, params) => this.pipe.send(method, params, sessionId),
      on: (method, handler) => {
        emitter.on(method, handler);
        return () => emitter.off(method, handler);
      },
      close: () => this.close(targetId),
    };
    this.sessions.set(sessionId, emitter);
    this.tabs.set(targetId, { page, sessionId });
    page.on("Page.javascriptDialogOpening", ({ type }) => {
      void page.send("Page.handleJavaScriptDialog", { accept: type === "beforeunload" }).catch(() => {});
    });
    await Promise.all([
      page.send("Page.enable"),
      // A popup can hide its opener in the native window. Both may still have live viewers.
      page.send("Emulation.setFocusEmulationEnabled", { enabled: true }),
      page.send("Emulation.setDeviceMetricsOverride", {
        width: 1280,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      }),
    ]);
    return page;
  }
  private async park(targetId: string) {
    // Chrome can restore its window for a site-created popup. Keep its opener
    // relationship and stream the real popup, rather than rewriting links.
    // On macOS the popup can still be restoring its window when CDP
    // acknowledges minimization. Recheck after the transition and retry
    // before hiding the app: AppKit may ignore changes to a hidden window.
    try {
      for (const wait of process.platform === "darwin" ? [0, 100, 250, 500] : [0]) {
        if (wait) await delay(wait);
        const { windowId, bounds } = await this.pipe.send("Browser.getWindowForTarget", { targetId });
        if (bounds.windowState === "minimized" && wait) break;
        if (bounds.windowState === "normal")
          await this.pipe.send("Browser.setWindowBounds", { windowId, bounds: { windowState: "minimized" } });
      }
    } finally {
      await this.pipe.hideOnMac();
    }
  }
  // Simultaneous opens must not each create a first window. All further tabs
  // join the same minimized window without focusing or selecting them.
  private opening = Promise.resolve();
  open() {
    const result = this.opening.then(() => this.openTab());
    this.opening = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  private async openTab() {
    const first = !this.tabs.size;
    // macOS animates minimization, so start the blank window at the far
    // display edge and minimize it before loading any content.
    const placement = process.platform === "darwin" ? { left: -30000, top: 30000 } : {};
    const { targetId } = await this.pipe.send("Target.createTarget", {
      url: "about:blank",
      background: true,
      ...(first ? { newWindow: true, windowState: "minimized", ...placement } : {}),
    });
    try {
      return await this.attach(targetId);
    } catch (error) {
      await this.close(targetId).catch(() => {});
      throw error;
    }
  }
  async stop() {
    clearInterval(this.refresh);
    this.stopping = true;
    await this.pipe.stop();
  }
}

export class Chrome {
  private profileDir: string;
  private events: Events;
  private browser: Promise<Browser> | undefined;
  constructor(profileDir: string, events: Events) {
    this.profileDir = profileDir;
    this.events = events;
  }
  private async start(crashed: () => void) {
    const display = await chromeDisplay();
    try {
      const browser = new Browser(this.profileDir, { ...this.events, crashed }, display);
      await browser.ready;
      return browser;
    } catch (error) {
      display.close();
      throw error;
    }
  }
  async open() {
    const starting = (this.browser ??= this.start(() => {
      if (this.browser !== starting) return;
      this.browser = undefined;
      this.events.crashed();
    }));
    const browser = await starting.catch((error) => {
      if (this.browser === starting) this.browser = undefined;
      throw error;
    });
    if (this.browser !== starting) throw new Error("Chrome is closed");
    return browser.open();
  }
  async stop() {
    const starting = this.browser;
    this.browser = undefined;
    const browser = await starting?.catch(() => undefined);
    await browser?.stop();
  }
}
