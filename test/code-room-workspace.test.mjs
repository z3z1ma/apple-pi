// One shell, two owned-machine documents. Requests never leave the fixture.
import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { chromium } from "playwright-core";
import { RoomChatState } from "../src/ui/code-room-chat-state.ts";

test("room chat retries the same intent once, deduplicates overlapping pages and counts only other people", async () => {
  const state = new RoomChatState(() => {});
  assert.deepEqual(state.request(), {});
  state.receive({ key: "self" }, true);
  assert.deepEqual(state.request(), { chatAfter: 0 });
  state.edit("Look here", { path: "spec.md", line: 2 });
  const requests = [];
  await state.send(async (body) => {
    requests.push(body);
    throw new Error("lost echo");
  });
  assert.match(state.error, /lost echo/);
  assert.equal(state.draft, "Look here");
  await state.send(async (body) => {
    requests.push(body);
  });
  assert.deepEqual(requests[1], requests[0]);
  assert.equal(state.draft, "");
  const chat = [
    { id: 1, key: "self" },
    { id: 2, key: "peer" },
  ];
  state.receive({ key: "self", chat }, true);
  state.receive({ key: "self", chat }, true);
  assert.equal(state.messages.length, 2);
  assert.equal(state.unread, 1);
  state.read();
  assert.equal(state.unread, 0);
  assert.deepEqual(state.request(), { chatAfter: 2 });
});

const entry = `
import {createRoot} from 'react-dom/client';
import {bindRoomFrame,useRoomSeat,useRoomStatus,useRoomChanges} from './src/ui/workspace-rooms.ts';
const root=createRoot(document.querySelector('main'));
function Editor(){
 const {room,client,join}=useRoomSeat();
 useRoomChanges();
 if(!client)return <button onClick={()=>join({id:'room',host:{id:'mac'},access:'ticket'})}>Join</button>;
 window.client=client;
 return <><output>{client.ended?'Ended':client.doc?.buffer.text}</output>
 <button onClick={()=>room.leave(client)}>Leave</button></>;
}
function Status(){return <output>{useRoomStatus('cloud')} / {useRoomStatus('other')} / {useRoomStatus()}</output>}
window.display=show=>root.render(show?<Editor/>:null);
window.mount=()=>{
 const iframe=document.createElement('iframe');
 iframe.dataset.network='cloud'; iframe.src='/editor';
 const detach=bindRoomFrame(iframe,'cloud');
 window.unmount=()=>{detach();iframe.remove()};
 document.body.append(iframe);
};
if(window===top){root.render(<Status/>);window.mount()}else window.display(true);
`;

test("a discarded split does not leave, retarget, or lose the original participant's draft", async (t) => {
  const { outputFiles } = await build({
    stdin: { contents: entry, resolveDir: process.cwd(), loader: "tsx" },
    bundle: true,
    jsx: "automatic",
    write: false,
    define: { "process.env.NODE_ENV": '"production"' },
  });
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const requests = [],
    errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  let revoked = false,
    away = false;
  await page.route("**/*", (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/" || path === "/editor")
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><main></main><script src="/app.js"></script>',
      });
    if (path === "/app.js") return route.fulfill({ contentType: "text/javascript", body: outputFiles[0].text });
    if (path !== "/api/network/owner/cloud/api/network/code-room") {
      errors.push(path);
      return route.abort();
    }
    const body = request.postDataJSON();
    requests.push(body);
    if (body.type === "leave") return route.fulfill({ json: [] });
    if (revoked) return route.fulfill({ status: 410, json: {} });
    const view = {
      path: "spec.md",
      key: "self",
      draft: { text: "spec", revision: 0, history: [], selections: {} },
      files: [{ path: "spec.md" }],
      members: [],
    };
    if (away && body.chatAfter === 0) view.chat = [{ id: 1, key: "peer", text: "review" }];
    return route.fulfill({ json: { view, agents: [], chat: true } });
  });
  await page.goto("https://work.test/");
  const frame = page.frameLocator("iframe");
  await frame.getByText("Join").click();
  await frame.getByText("spec").waitFor();
  await frame.locator("main").evaluate(() => {
    client.chat.edit("unsent chat");
    window.display(false);
  });
  await frame.locator("output").waitFor({ state: "detached" });
  await frame.locator("main").evaluate(() => window.display(true));
  await frame.getByText("spec").waitFor();
  await frame.locator("main").evaluate(() => {
    client.composing = true;
    client.input(5, 5, "spec!");
  });
  await page.evaluate(() => window.unmount());
  away = true;
  await page.getByText("1 new / /").waitFor();
  assert.ok(!requests.some((b) => b.type === "leave"));
  await page.evaluate(() => window.mount());
  await frame.getByText("spec!").waitFor();
  assert.deepEqual(
    await frame.locator("main").evaluate(() => [client.chat.draft, client.composing, client.selection.head]),
    ["unsent chat", false, 5],
  );
  const pending = requests.filter((b) => b.update?.change);
  assert.ok(pending.length);
  assert.equal(new Set(pending.map((b) => b.update.change.id)).size, 1);
  revoked = true;
  await frame.getByText("Ended").waitFor();
  await frame.getByText("Leave").click();
  await frame.getByText("Join").waitFor();
  assert.equal(new Set(requests.map((b) => b.tab)).size, 1);
  assert.equal(requests.filter((b) => b.type === "leave").length, 1);
  assert.deepEqual(errors, []);
});
