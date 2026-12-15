import type { BrowserEvent, BrowserInfo } from "./browser-contract.ts";
import type { ChromePage } from "./browser-chrome.ts";
import { density, screencast } from "./browser-stream.ts";
import { input, navigate } from "./browser-navigation.ts";
import { browserAgent } from "./browser-agent.ts";

export type TabDetails = Omit<BrowserInfo, "driver">;
type Driver = { key: string; name: string };
type Viewer = (event: BrowserEvent) => void;
const observing = new Set(["snapshot", "screenshot", "text", "get"]);
const navigation = new Set(["navigate", "back", "forward", "reload", "stop"]);

function validDimension(value: number, min: number, max: number) {
  return Number.isInteger(value) && value >= min && value <= max;
}

export class BrowserTab {
  readonly details: TabDetails;
  readonly changed: (kind?: "metadata") => void;
  private viewers = new Map<string, Viewer>();
  private owner: Driver | undefined;
  private lease: NodeJS.Timeout | undefined;
  private width = 1280;
  private height = 800;
  private scale = 1;
  private loading = false;
  private last: BrowserEvent | undefined;
  private stopCast: (() => void) | undefined;
  private active: Promise<ChromePage> | undefined;
  private launch: () => Promise<ChromePage>;
  private closed = false;
  page: ChromePage | undefined;

  constructor(details: TabDetails, changed: (kind?: "metadata") => void, launch: () => Promise<ChromePage>) {
    this.details = details;
    this.changed = changed;
    this.launch = launch;
  }
  info(): BrowserInfo {
    return { ...this.details, driver: this.owner?.name ?? null };
  }
  private status() {
    const { title, url, driver } = this.info();
    for (const [key, send] of this.viewers)
      send({
        type: "status",
        title,
        url,
        driver,
        control: this.owner?.key === key,
        width: this.width,
        height: this.height,
        scale: this.scale,
        loading: this.loading,
      });
  }
  private broadcast(event: BrowserEvent) {
    this.viewers.forEach((send) => send(event));
  }
  update(title: string, url: string) {
    if (this.closed || (title === this.details.title && url === this.details.url)) return;
    Object.assign(this.details, { title, url });
    this.status();
    this.changed("metadata");
  }
  private paint() {
    if (!this.page || !this.viewers.size || this.stopCast) return;
    this.stopCast = screencast(this.page, this.width, this.height, this.scale, (event) => {
      if (event.type === "frame") this.last = event;
      this.broadcast(event);
    });
  }
  bind(page: ChromePage) {
    this.page = page;
    // Nested frames can start or finish long after the main document. Balance them
    // independently so an aborted navigation does not strand the Stop button.
    const frames = new Set<string>();
    const updateLoading = () => {
      if (this.loading === Boolean(frames.size)) return;
      this.loading = Boolean(frames.size);
      this.status();
    };
    page.on("Page.frameStartedLoading", ({ frameId }) => {
      frames.add(frameId);
      updateLoading();
    });
    const finished = ({ frameId }: { frameId: string }) => {
      frames.delete(frameId);
      updateLoading();
    };
    page.on("Page.frameStoppedLoading", finished);
    page.on("Page.frameDetached", finished);
    this.paint();
  }
  // After a restart the tab is visible in the rail but makes no network requests until used.
  private async restore() {
    const url = this.details.url;
    const page = await this.launch();
    if (this.closed) {
      await page.close();
      throw new Error("Browser tab closed.");
    }
    this.bind(page);
    if (url !== "about:blank") await navigate(page, "navigate", url);
    return page;
  }
  ready() {
    if (this.closed) throw new Error("Browser tab closed.");
    if (this.active) return this.active;
    if (this.page) return Promise.resolve(this.page);
    this.active = this.restore().finally(() => {
      this.active = undefined;
    });
    return this.active;
  }
  attach(key: string, send: Viewer) {
    this.viewers.set(key, send);
    this.status();
    if (this.last) send(this.last);
    this.paint();
    void this.ready().catch((error: Error) => send({ type: "error", error: error.message }));
    return () => {
      if (this.viewers.get(key) !== send) return;
      this.viewers.delete(key);
      if (this.owner?.key === key) this.control(undefined);
      if (!this.viewers.size) this.pause();
    };
  }
  private pause() {
    this.stopCast?.();
    this.stopCast = undefined;
    this.last = undefined;
  }
  disconnect(closed: boolean) {
    this.closed = closed;
    this.pause();
    this.page = undefined;
    this.loading = false;
    this.width = 1280;
    this.height = 800;
    this.scale = 1;
    clearTimeout(this.lease);
    this.owner = undefined;
    if (!closed) this.broadcast({ type: "disconnected" });
    else this.broadcast({ type: "closed" });
    this.viewers.clear();
  }
  private control(driver: Driver | undefined) {
    clearTimeout(this.lease);
    this.owner = driver;
    this.status();
    this.changed();
    return {};
  }
  private require(key: string) {
    if (this.owner?.key !== key)
      throw new Error(this.owner ? `${this.owner.name} controls this tab.` : "Take control first.");
    return this.owner;
  }
  // A handoff revokes outstanding multi-step actions, not just admission of new calls.
  private async guarded(driver: Driver, check?: () => void): Promise<ChromePage> {
    const page = await this.ready();
    return {
      send: async (method, params) => {
        if (this.owner !== driver || this.closed) throw new Error("Browser control changed.");
        check?.();
        return page.send(method, params);
      },
      on: (method, handler) => page.on(method, handler),
      close: () => page.close(),
    };
  }
  private async resize(page: ChromePage, { width, height, scale = 1 }: Record<string, any>) {
    if (!Number.isFinite(scale) || scale < 1 || scale > 2) throw new Error("Invalid viewport scale.");
    if (!validDimension(width, 320, 2560) || !validDimension(height, 200, 1600))
      throw new Error("Invalid viewport size.");
    // Keep the page's CSS geometry and CDP input coordinates independent of the
    // viewer's pixel density. Bound raster work to our largest 1x viewport.
    const deviceScaleFactor = density(width, height, scale);
    await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor, mobile: false });
    // Chrome fixes the cast's maximum resolution when it starts, even if the
    // viewport subsequently grows. Keep the previous image in the client.
    this.pause();
    this.scale = scale;
    this.width = width;
    this.height = height;
    this.status();
    this.paint();
    return {};
  }
  async human(driver: Driver, action: string, body: Record<string, any>) {
    if (!this.viewers.has(driver.key)) throw new Error("Reconnect to this browser tab first.");
    if (action === "take" || (action === "claim" && !this.owner)) return this.control(driver);
    const owner = this.require(driver.key);
    if (action === "claim") return {};
    if (action === "release") return this.control(undefined);
    const page = await this.guarded(owner);
    if (action === "resize") return this.resize(page, body);
    if (action === "input") return input(page, body.events);
    return navigate(page, action, body.url);
  }
  handoff(key: string, agent: Driver) {
    this.require(key);
    return this.give(agent);
  }
  assign(agent: Driver) {
    // A navigation may outlast the opening request's original ownership. A
    // human who took over while it loaded must not be displaced on completion.
    if (!this.closed && !this.owner) this.give(agent);
  }
  private give(agent: Driver) {
    this.control(agent);
    this.renew();
    return {};
  }
  private renew() {
    clearTimeout(this.lease);
    this.lease = setTimeout(() => this.control(undefined), 30000);
  }
  async agent({ key, name }: Driver, body: Record<string, any>, check: () => void, close: () => Promise<void>) {
    const { action } = body;
    if (observing.has(action)) {
      const page = await this.ready();
      check();
      return browserAgent(page, body);
    }
    if (action === "release") {
      this.require(key);
      return this.control(undefined);
    }
    if (!this.owner) this.control({ key, name });
    const owner = this.require(key);
    this.renew();
    if (action === "take") return {};
    if (action === "close") {
      await close();
      return {};
    }
    const page = await this.guarded(owner, check);
    if (navigation.has(action)) return navigate(page, action, body.url);
    return browserAgent(page, body);
  }
}
