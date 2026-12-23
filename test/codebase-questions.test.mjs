// node --test test/codebase-questions.test.mjs (installed Chrome; no live host)
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";

const revision = `sha256:${"a".repeat(64)}`;
const entry = `
import {createRoot} from 'react-dom/client';
import {Live} from './src/ui/facts.ts';
import {useCodeQuestions} from './src/ui/codebase-questions.tsx';
import {evidenceGroup} from './src/ui/codebase-line-menu.tsx';
const state = {commands:[],trajectories:[{id:'paired',name:'Lead',cwd:'/project'}]};
window.events=[];
function Demo() {
  const {value,dialog}=useCodeQuestions(state,'/project',new Map(),tab=>events.push(tab));
  const {actions}=evidenceGroup([2,3],{
    canAttach:true, onAttach:()=>{}, onDiscuss:(...lines)=>events.push(lines),
    onAsk:(...lines)=>value.ask({path:'a.ts',revision:'${revision}',lines})
  },()=>true);
  return <Live.Provider value={true}>
    {actions.map(({label,run})=><button key={label} onClick={run}>{label}</button>)}
    {dialog}
  </Live.Provider>;
}
createRoot(document.body).render(<Demo/>);
`;

test("discuss uses the selected lines; separate questions keep the pairing and require an explicit split", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    outdir: "out",
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(3000);
  const operations = [];
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (pathname === "/") return route.fulfill({ contentType: "text/html", body: "<!doctype html><body></body>" });
    if (pathname === "/api/codebase/file") return route.fulfill({ json: { revision, text: "one\ntwo\nthree\nfour" } });
    operations.push([pathname, request.postDataJSON()]);
    return route.fulfill({ json: { id: "answer", name: "Answer" } });
  });
  const click = (name) => page.getByRole("button", { name, exact: true }).click();
  const events = () => page.evaluate(() => window.events);
  for (const agent of ["paired", "new"]) {
    await page.goto(`https://questions.test/?agent=${agent}`);
    await page.addScriptTag({ content: outputFiles.find((file) => file.path.endsWith(".js")).text });
    await click("Discuss in π");
    assert.deepEqual(await events(), [[2, 3]]);
    await click("Ask separately…");
    await page.locator("textarea").fill("Why?");
    await click(agent === "paired" ? "Ask in Side-Thread" : "Ask new agent");
    await page.getByRole("button", { name: "Back to code" }).waitFor();
    assert.deepEqual(await events(), [[2, 3]]);
    assert.equal(new URL(page.url()).searchParams.get("agent"), agent);
    const ref = `file:/project/a.ts@${revision}#L2-L3`;
    assert.equal(operations.length, 1);
    const [[path, operation]] = operations.splice(0);
    assert.ok(operation.message.includes(ref));
    assert.ok(operation.message.endsWith("Selected code:\ntwo\nthree"));
    if (agent === "paired") {
      assert.equal(path, "/api/tools/fork");
      assert.equal(operation.from, agent);
      assert.deepEqual(operation.refs, [ref]);
      await click("Open in split");
      assert.deepEqual(await events(), [[2, 3], "agent:answer"]);
    } else {
      assert.equal(path, "/api/tools/spawn");
      assert.equal(operation.cwd, "/project");
      await click("Back to code");
      assert.deepEqual(await events(), [[2, 3]]);
    }
  }
  assert.deepEqual(errors, []);
});
