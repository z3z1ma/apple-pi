// node --test test/mobile-writing.test.mjs (installed Chrome; all requests intercepted)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const entry = `
import {createRoot} from 'react-dom/client';
import {createRef} from 'react';
import {Composer} from './src/ui/composer.tsx';
import {bindViewer} from './src/ui/identity.ts';
bindViewer({person:{id:'solo',role:'owner'},people:[]});
const state = {host:{id:"mock"},commands:[],cwd:"/demo",views:[],attention:[],terminals:[],browsers:[],
  trajectories:[{name:"Test",id:"id",state:"idle",cwd:"/demo"}],tasks:[],extensions:[],elicitations:[],consultations:[]};
createRoot(document.body).render(<Composer state={state} anchor={null} away={false} context="agent:Test"
  to={{kind:'trajectory',name:'Test'}} input={createRef()} handle={createRef()} live onActs={()=>{}}/>);
`;

test("mobile Enter edits the draft; only Send delivers it, even at desktop width", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    outdir: "out",
    write: false,
    loader: { ".woff2": "dataurl" },
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  for (const mode of ["native", "touch", "desktop"]) {
    const page = await browser.newPage({
      hasTouch: mode === "touch",
      viewport: { width: mode === "native" ? 1000 : 360, height: 700 },
    });
    page.setDefaultTimeout(4000);
    const sent = [];
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    await page.route("**/*", (route) => {
      const req = route.request();
      if (req.isNavigationRequest())
        return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
      if (req.url().endsWith("/api/tools/send")) {
        sent.push(req.postDataJSON().message);
        return route.fulfill({ json: { status: "accepted" } });
      }
      return route.fulfill({ json: [] });
    });
    await page.goto("https://example.test/agent/Test");
    if (mode === "native")
      await page.evaluate(() => {
        window.ApplePiMobile = { postMessage() {} };
      });
    await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith(".js")).text });
    const draft = page.locator("textarea[name=text]");
    assert.equal(await draft.getAttribute("enterkeyhint"), mode === "desktop" ? null : "enter");
    if (mode !== "desktop") {
      await draft.fill("@Te");
      await draft.press("Enter");
      assert.equal(await draft.inputValue(), "@Te\n");
    }
    await draft.fill("one");
    await draft.press(mode === "desktop" ? "Shift+Enter" : "Enter");
    await draft.pressSequentially("two");
    assert.equal(await draft.inputValue(), "one\ntwo");
    assert.deepEqual(sent, []);
    const delivery = page.waitForResponse("**/api/tools/send");
    if (mode === "desktop") await draft.press("Enter");
    else await page.locator("button.send").click();
    await delivery;
    assert.deepEqual(sent, ["one\ntwo"]);
    assert.deepEqual(errors, []);
    await page.close();
  }
});
