// node --test test/desktop-material.test.mjs (installed Chrome, no host or network)
import { test } from "node:test";
import assert from "node:assert/strict";
import { workspace } from "./ui-fixture.mjs";
import { desktopPreferences, paletteId } from "../src/core/desktop-preferences.ts";

const entry = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import './src/ui/rail.css';
import './src/ui/frame.css';
import './src/ui/desktop-material.css';
import {Settings,openSettings,applyTheme,setPalette} from './src/ui/settings.tsx';
import {connectPreferences} from './src/ui/preferences.ts';
window.setPalette = setPalette;
window.writes = [];
connectPreferences(window.prefs, async patch => window.writes.push(patch));
applyTheme();
createRoot(document.getElementById('root')).render(<div className="app">
  <div className="hostbar"/><nav className="rail"><div className="rail-spine">Places</div></nav>
  <button onClick={()=>openSettings()}>Settings</button><Settings/>
</div>);
`;

const key = "apple-pi-frame-opacity";

test("Mac tint previews and persists across one uninterrupted header and Places frame", async (t) => {
  const { page, launch: render } = await workspace(t, entry);
  async function launch(prefs) {
    await render(prefs);
    await page.getByRole("button", { name: "Settings" }).click();
  }
  const alpha = (selector) =>
    page.locator(selector).evaluate((element) => {
      const ctx = document.createElement("canvas").getContext("2d");
      ctx.fillStyle = getComputedStyle(element).backgroundColor;
      ctx.fillRect(0, 0, 1, 1);
      return ctx.getImageData(0, 0, 1, 1).data[3];
    });
  await launch();
  const slider = page.getByRole("slider", { name: "Window frame opacity" });
  assert.equal(await slider.inputValue(), "78");
  assert.equal(await alpha(".app"), 199);
  assert.equal(await alpha(".rail-spine"), 0);
  const { x, y, width, height } = await slider.boundingBox();
  await page.mouse.move(x + width * 0.45, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width, y + height / 2, { steps: 6 });
  assert.equal(await alpha(".app"), 255);
  assert.deepEqual(await page.evaluate(() => window.writes), []);
  await page.mouse.up();
  assert.equal(await alpha(".app"), 255);
  const saved = { [key]: 100 };
  assert.deepEqual(await page.evaluate(() => window.writes), [saved]);
  for (const invalid of [59, 101, 75.5, "90%"])
    assert.equal(desktopPreferences.safeParse({ [key]: invalid }).success, false);
  await launch(saved);
  assert.equal(await slider.inputValue(), "100");
  await page.getByRole("button", { name: "Reset window frame opacity" }).click();
  assert.equal(await slider.inputValue(), "78");
  await slider.press("Home");
  assert.equal(await alpha(".app"), 153);
  await page.locator(".rail-spine").evaluate((el) => el.setAttribute("data-labels", "true"));
  for (const colorScheme of ["light", "dark"]) {
    await page.emulateMedia({ colorScheme });
    for (const palette of paletteId.options) {
      await page.evaluate((id) => window.setPalette(id), palette);
      const surfaces = await page
        .locator(".hostbar, .rail, .rail-spine")
        .evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).backgroundColor));
      assert.equal(new Set(surfaces).size, 1, `${palette} ${colorScheme}`);
      assert.equal(await alpha(".rail-spine"), palette === "contrast" ? 255 : 0);
      assert.equal(await slider.isVisible(), palette !== "contrast");
    }
  }
  await page.evaluate(() => window.setPalette("apple-pi"));
  await page.emulateMedia({ contrast: "more" });
  assert.equal(await slider.isVisible(), false);
  assert.equal(await alpha(".rail-spine"), 255);
});

const rail = `
import {createRoot} from 'react-dom/client';
import './src/ui/tokens.css';
import './src/ui/base.css';
import './src/ui/shell.css';
import {bindViewer} from './src/ui/identity.ts';
import {Live} from './src/ui/facts.ts';
import {Rail} from './src/ui/rail.tsx';
import {Layout,loadLayout} from './src/ui/layout.tsx';
import {useRoute,go} from './src/ui/route.ts';
import {Workspace} from './src/ui/views/host.tsx';
window.go=go;
import {CatchUpSummary} from './src/ui/catch-up-mark.ts';
import {connectPreferences} from './src/ui/preferences.ts';
import './src/ui/frame.css';
import './src/ui/desktop-material.css';
bindViewer({person:{id:'solo',role:'owner'},people:[]});
window.writes=[];
connectPreferences(window.prefs,async patch=>window.writes.push(patch));
loadLayout();
const state={cwd:'/work',host:{hostname:'local'},commands:[],terminals:[],browsers:[],extensions:[],
 views:['one','two'].map(name=>({agent:'Anna',path:'/work/'+name+'.json',revision:'rev',created:new Date().toISOString(),changed:new Date().toISOString()})),
 trajectories:['Anna','Ben'].map((name,i)=>({id:name,name,state:'idle',cwd:'/work',written:i?0:6,pending:0,created_at:new Date().toISOString()})),
 tasks:['ready','draft','blocked','closed','draft'].map((status,id)=>({status,id,participants:[]})),
 taskRuns:[{id:0,count:2},{id:1,count:1}],elicitations:[{id:1,status:'pending'}],
 supervisorRunning:true};
function App(){
 const {place}=useRoute();
 return <Live.Provider value={true}><CatchUpSummary.Provider value={{count:125}}>
 <div className="app"><div className="hostbar"/><div className="body">
 <Workspace.Provider value={{state}}><Rail state={state} place={place} needs={[]}/></Workspace.Provider><main className="main" tabIndex={0}>{place.view}</main><Layout panel={false}/>
 </div></div></CatchUpSummary.Provider></Live.Provider>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;

test("Places docks across navigation and Cmd+B leaves the agent column alone", async (t) => {
  const { page, launch } = await workspace(t, rail);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await launch();
  const places = page.locator(".place-labels");
  const width = async (selector) => (await page.locator(selector).boundingBox()).width;
  await places.waitFor();
  assert.equal(await page.locator('[data-route="Observations"]').count(), 0);
  for (const [button, count] of [
    ['[title="Tasks"]', "2"],
    ['[title="Decisions"]', "1"],
    [".browse-agents", "6"],
    ['[title="Catch up"]', "99+"],
  ]) {
    const badge = page.locator(button + " .place-badge");
    assert.equal(await badge.innerText(), count);
    assert.ok(await badge.isVisible());
  }
  assert.ok(await page.locator(".place-working").isVisible());
  const full = await width("main");
  await places.click();
  const docked = await width("main");
  assert.equal(full - docked, 136);
  assert.deepEqual(
    await page.evaluate(() => {
      const spine = getComputedStyle(document.querySelector(".rail-spine"));
      return [
        spine.boxShadow,
        spine.borderRightWidth,
        getComputedStyle(document.querySelector(".rail")).borderRightWidth,
        getComputedStyle(document.querySelector(".body"), "::after").left,
      ];
    }),
    ["none", "0px", "0px", "184px"],
  );
  await page.locator('[title="Tasks"]').click();
  await page.locator("main").click();
  assert.equal(await page.locator("main").innerText(), "tasks");
  assert.equal(await width("main"), docked);
  const prefs = await page.evaluate(() => window.writes.at(-1));
  assert.ok(desktopPreferences.safeParse(prefs).success);
  await launch(prefs);
  await places.waitFor();
  assert.equal(await width("main"), docked);
  await page.locator(".browse-agents").click();
  const roster = await width(".rail-scroll");
  assert.ok(roster > 200);
  await page.keyboard.press("Meta+b");
  assert.equal(await width(".rail-scroll"), roster);
  assert.equal(await width(".rail-spine"), 48);
  await page.keyboard.press("Control+b");
  assert.equal(await width(".rail-spine"), 184);
  await page.locator(".rail-edge").press("ArrowRight");
  assert.equal(await width(".rail-scroll"), roster + 16);
  await places.click();
  assert.equal(await width(".rail-scroll"), roster + 16);
  await places.click();
  assert.deepEqual(errors, []);
  await page.setViewportSize({ width: 390, height: 820 });
  await places.waitFor({ state: "detached" });
  await page.setViewportSize({ width: 1080, height: 820 });
  await places.waitFor();
  assert.equal(await width(".rail-spine"), 184);
});

test("Agents and Instruments navigate, remember selections and never toggle the current view", async (t) => {
  const { page, launch } = await workspace(t, rail);
  await launch();
  async function visit(label, path) {
    const button = page.locator(`.go-to button[title="${label}"]`);
    await button.click();
    assert.equal(new URL(page.url()).pathname, path);
    assert.equal(await button.getAttribute("aria-current"), "true");
    assert.equal(await button.getAttribute("aria-expanded"), null);
    assert.ok(await page.locator(".rail-scroll").isVisible());
  }
  await visit("Agents", "/agent/Anna");
  await page.evaluate(() => window.go("/agent/Ben"));
  await visit("Instruments", "/view/Anna/one");
  await page.evaluate(() => window.go("/view/Anna/two"));
  await page.locator('[title="Tasks"]').click();
  for (let i = 0; i < 2; i++) await visit("Agents", "/agent/Ben");
  for (let i = 0; i < 2; i++) await visit("Instruments", "/view/Anna/two");
});

test("Desktop updates check quietly, install in one click and allow a failed install to be retried", async (t) => {
  const { page, launch } = await workspace(t, rail);
  await page.clock.install();
  await page.addInitScript(() => {
    window.checks = window.installs = 0;
    window.applePiUpdates = {
      async check() {
        window.checks++;
        if (window.checks === 1) throw new Error("Offline");
        if (window.checks === 2) return null;
        return { version: "1.2.3", source: "Homebrew" };
      },
      async install() {
        window.installs++;
        if (window.installs === 1) throw new Error("Homebrew is locked");
      },
    };
  });
  await launch();
  await page.waitForFunction(() => window.checks === 1);
  const update = page.getByRole("button", { name: "Update and restart" });
  const interval = 4 * 60 * 60 * 1000;
  await page.clock.fastForward(interval);
  assert.equal(await page.evaluate(() => window.checks), 2);
  assert.equal(await update.count(), 0);
  assert.equal(await page.getByRole("dialog").count(), 0);
  await page.clock.fastForward(interval);
  assert.match(await update.getAttribute("title"), /1\.2\.3 from Homebrew/);
  assert.ok((await update.boundingBox()).y < (await page.locator(".spine-settings").boundingBox()).y);
  await page.locator(".place-labels").click();
  assert.ok(await update.evaluate((button) => button.scrollWidth <= button.clientWidth));
  await update.click();
  const failure = page.getByRole("dialog", { name: "Update failed" });
  assert.match(await failure.innerText(), /Homebrew is locked/);
  assert.equal(await page.evaluate(() => window.installs), 1);
  await failure.getByRole("button", { name: "Retry and restart" }).click();
  const busy = page.getByRole("button", { name: "Updating…" });
  await page.waitForFunction(() => window.installs === 2);
  assert.ok(await busy.isDisabled());
  await page.clock.fastForward(interval);
  assert.equal(await page.evaluate(() => window.checks), 3);
});

test("An update requires the desktop bridge and identifies the Windows installer", async (t) => {
  const { page, launch } = await workspace(t, rail);
  await launch();
  await page.locator(".spine-settings").waitFor();
  assert.equal(await page.locator(".spine-update").count(), 0);
  await page.addInitScript(() => {
    window.applePiUpdates = {
      async check() {
        document.documentElement.dataset.desktop = "windows";
        return { version: "1.2.4", source: "GitHub" };
      },
      async install() {
        throw "Could not start the installer";
      },
    };
  });
  await launch();
  const update = page.getByRole("button", { name: "Open installer" });
  assert.match(await update.getAttribute("title"), /1\.2\.4 from GitHub/);
  await update.click();
  assert.match(await page.getByRole("dialog").innerText(), /Could not start the installer/);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.ok(await update.isEnabled());
});
