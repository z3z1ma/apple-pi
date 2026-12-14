// A real temporary host and scripted perspectives. No credentials, model calls or network changes.
import { setTimeout as delay } from "node:timers/promises";
import { fauxAssistantMessage, fauxProvider, type FauxResponseFactory } from "@earendil-works/pi-ai";
import { launchBrowser, send, serve, settled, startHost, tempDir, until } from "./harness.ts";

const simulator = `<style>
*{box-sizing:border-box}
body{
  --flow:light-dark(#087463,#62d6bc);--field:light-dark(#f5f8f8,#141819);
  --edge:light-dark(#434c51,#909b9f);--metal:light-dark(#dfe5e7,#485256);
  --shine:light-dark(#fff,#687276);--shade:light-dark(#aeb9bf,#323b40);
  margin:0;min-height:100vh;display:grid;grid-template-rows:auto 1fr auto;font:13px/1.45 var(--f-sans);
}
body[data-step="1"]{--flow:light-dark(#a45408,#ffb95c)}
body[data-step="2"]{--flow:var(--fg-3)}
header,footer,label{display:flex;align-items:center}
header{justify-content:space-between;flex-wrap:wrap;gap:6px 12px;padding:11px 16px;border-bottom:1px solid var(--line)}
.picker{position:relative;max-width:100%}
select{appearance:none;cursor:pointer;border-radius:6px;padding:0 32px 0 11px;height:32px;max-width:100%;font-weight:550;box-shadow:0 1px 2px #00000009}
.picker svg{position:absolute;right:10px;top:9px;pointer-events:none;color:var(--fg-2)}
label{cursor:pointer;gap:9px;min-height:30px;font-weight:500;user-select:none}
input{appearance:none;cursor:pointer;width:32px;height:19px;margin:0;padding:2px;border:none;border-radius:20px;background:light-dark(#999fa3,#62686c);transition:background .16s}
input:checked{background:light-dark(#242c30,#dfe6e8)}
input:before{content:'';display:block;background:white;box-shadow:0 1px 3px #0004;width:15px;height:15px;border-radius:50%;transition:transform .16s}
input:checked:before{transform:translateX(13px);background:light-dark(white,#202527)}
label:hover input{outline:3px solid var(--select)}
input:focus-visible,select:focus-visible{outline:2px solid var(--ink);outline-offset:3px}
main{
  display:grid;place-items:center;min-height:146px;
  background:radial-gradient(circle,light-dark(#344b5729,#b8d3dd24) .8px,transparent 1px) center/14px 14px,var(--field);
}
.network{
  width:min(88%,620px);display:grid;grid-template-columns:repeat(2, minmax(0,1fr));align-items:center;
  --device:min(22vw,clamp(100px,39vh,148px));padding:8px 0 34px;
}
.machine{position:relative;grid-row:1;width:var(--device);text-align:center}
.machine svg{display:block;width:100%;stroke:var(--edge);stroke-linecap:round;stroke-linejoin:round;stroke-width:1.3;fill:none}
.machine span,#state{position:absolute;left:50%;transform:translateX(-50%);white-space:nowrap;background:var(--field);padding:0 5px}
.machine span{top:calc(100% + 6px);font-weight:550}
.laptop{grid-column:1}.host{grid-column:2;justify-self:end}
.link{grid-column:1/-1;grid-row:1;margin:0 var(--device);position:relative;display:grid;place-items:center;color:var(--flow)}
.link:before,.link:after{content:'';position:absolute;width:5px;height:5px;background:var(--field);border:1.5px solid;border-radius:50%}
.link:before{left:0}.link:after{right:0}
.wire{position:absolute;left:5px;right:5px;border-top:2px dotted currentColor;opacity:.7}
[data-step="0"] .wire{border-top-style:solid;opacity:.55}
[data-step="0"] .wire:before{content:'';position:absolute;width:6px;height:6px;top:-4px;background:currentColor;border-radius:50%;animation:travel 1.5s ease-in-out both}
@keyframes travel{from{left:0;opacity:0}15%,85%{opacity:1}to{left:calc(100% - 6px);opacity:0}}
.node{z-index:1;display:grid;place-items:center;width:29px;height:29px;border-radius:50%;background:currentColor;box-shadow:0 0 0 4px var(--field),0 0 0 8px color-mix(in srgb,currentColor 12%,transparent)}
.node path{display:none;stroke:var(--bg);stroke-width:2.3;stroke-linecap:round;stroke-linejoin:round;fill:none}
[data-step="0"] .ok,[data-step="1"] .pause,[data-step="2"] .off{display:block}
#state{bottom:calc(100% + 11px);font-weight:650}
footer{justify-content:center;padding:12px 16px;min-height:47px;border-top:1px solid var(--line);text-align:center;color:var(--fg-2)}
output strong{font-weight:600;color:var(--fg)}
@media(max-width:420px){
  header{padding:8px 10px}select,label,.network{font-size:12px}footer{padding-block:8px;text-wrap:balance}
  .network{width:95%;--device:23vw}.machine span{top:calc(100% + 12px)}
}
@media(max-width:350px){.picker,select{width:100%}label{width:100%;justify-content:space-between}.network{padding-top:21px;width:90%;--device:24vw}}
@media(max-height:255px){header,footer{padding-block:6px}footer{min-height:36px}main{min-height:126px}.network{--device:min(22vw,98px)}}
@media(prefers-reduced-motion:reduce){*,*:before{transition:none!important;animation:none!important}.wire:before{display:none}}
@media(forced-colors:active){input,select{appearance:auto}.picker svg,input:before{display:none}.node{border:1px solid}.node path{stroke:CanvasText}}
</style>
<header>
  <div class="picker">
    <select aria-label="Simulated policy"><option>Resume known host</option><option>Ask every time</option><option>Stay offline</option></select>
    <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="m3 5 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>
  </div>
  <label>Identity changed<input type="checkbox"></label>
</header>
<main aria-label="Connection from your laptop to a remote workspace">
  <div class="network">
    <div class="machine laptop">
      <svg viewBox="0 0 124 96" aria-hidden="true">
        <defs>
          <linearGradient id="alloy" x2="0" y2="1"><stop stop-color="var(--shine)"/><stop offset="1" stop-color="var(--metal)"/></linearGradient>
          <linearGradient id="glass" x2="1" y2="1"><stop stop-color="#35454d"/><stop offset="1" stop-color="#10191e"/></linearGradient>
          <radialGradient id="shadow"><stop stop-opacity=".25"/><stop offset="1" stop-opacity="0"/></radialGradient>
        </defs>
        <ellipse cx="62" cy="87" rx="62" ry="7" fill="url(#shadow)" stroke="none"/>
        <rect x="14" y="10" width="96" height="64" rx="5" fill="url(#alloy)"/>
        <rect x="17.5" y="14" width="89" height="56" rx="2.5" fill="url(#glass)" stroke="#192126"/>
        <circle cx="62" cy="12" r=".8" fill="var(--edge)" stroke="none"/>
        <path d="M18 24h88" stroke="#ffffff26"/>
        <path d="M23 19h.1m4 0h.1m4 0h.1" stroke="#abb7bf" stroke-width="2"/>
        <path d="m27 35 5 4-5 4m10 0h8" stroke="#83e5c9" stroke-width="2.5"/>
        <path d="M27 52h25m5 0h16M27 58h11m5 0h19" stroke="#9eafb7" stroke-width="2" opacity=".62"/>
        <path d="M4 83v2q1 3 7 3h102q6 0 7-3v-2" fill="var(--shade)"/>
        <path d="M14 73h96l10 10H4Z" fill="url(#alloy)"/>
        <path d="M22 76h80m-83 3h86" stroke-dasharray="4 2" stroke-width="1.7" opacity=".7"/>
        <path d="M51 83q1 2 3 2h16q2 0 3-2" fill="var(--edge)" stroke="none"/>
      </svg>
      <span>Your laptop</span>
    </div>
    <div class="link">
      <div class="wire"></div>
      <div class="node"><svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true">
        <path class="ok" d="m3.5 9 3.6 3.6 7.4-7.2"/><path class="pause" d="M6.5 4.5v9m5-9v9"/><path class="off" d="M4 9h10"/>
      </svg></div>
      <span id="state"></span>
    </div>
    <div class="machine host">
      <svg viewBox="0 0 124 96" aria-hidden="true">
        <defs>
          <g id="rack">
            <path d="M14 9 23 1Q24 0 27 0h70q3 0 4 1l9 8" fill="var(--metal)"/>
            <rect x="13" y="8" width="98" height="19" rx="3.5" fill="url(#alloy)"/>
            <rect x="18" y="12" width="24" height="11" rx="2" fill="#27353b" stroke="#192126"/>
            <circle cx="25" cy="17.5" r="2.4" fill="#61e1bf" stroke="none"/>
            <path d="M32 17.5h4" stroke="#a4b4bc" stroke-width="2"/>
            <path d="M53 14v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7m4-7v7" stroke-width="1.8" opacity=".8"/>
            <circle cx="101" cy="17.5" r="2.5" fill="var(--metal)"/>
          </g>
        </defs>
        <ellipse cx="62" cy="87" rx="60" ry="7" fill="url(#shadow)" stroke="none"/>
        <path d="M21 79v8h10v-8m62 0v8h10v-8" fill="var(--edge)"/>
        <use href="#rack" y="57"/><use href="#rack" y="35"/><use href="#rack" y="13"/>
        <path d="M29 17h21m4 0h4" stroke="var(--shine)"/>
      </svg>
      <span id="remote"></span>
    </div>
  </div>
</main>
<footer><output aria-live="polite"></output></footer>
<script>
const policy=document.querySelector('select'),swap=document.querySelector('input');
function draw(){
  const changed=swap.checked, i=policy.selectedIndex, step=i===0&&changed?1:i;
  document.body.dataset.step=step;
  document.querySelector('#state').textContent=['Reconnected','Paused','Offline'][step];
  document.querySelector('#remote').textContent=changed?'New · b42':'Studio · f19';
  const message=[
    '<strong>Same host.</strong> Work continues without a prompt.',
    changed?'<strong>Different host.</strong> Confirm its identity before continuing.':'Confirm the known host before continuing.',
    'No connection until you open the workspace.'
  ];
  document.querySelector('output').innerHTML=message[step];
}
document.onchange=draw;draw();</script>`;

const spec = {
  title: "What should happen when the network comes back?",
  description:
    "The remote workspace kept running. Try changing the host identity to see when a reconnect would interrupt you.",
  visual: { title: "Simulate a network interruption", html: simulator },
  fields: [
    {
      kind: "choice",
      id: "policy",
      label: "Reconnection policy",
      allowCustom: true,
      options: [
        { value: "resume", label: "Resume known host", description: "Ask only if the host identity changed." },
        { value: "ask", label: "Ask every time", description: "Wait for confirmation after every network loss." },
        { value: "offline", label: "Stay offline", description: "Do not reconnect until I reopen the workspace." },
      ],
    },
  ],
};
const capture = process.argv.includes("--capture");
const faux = fauxProvider();
function advice(wire: string) {
  const oren = wire.includes("participant Oren.");
  const iris = wire.includes("participant Iris.");
  const first = wire.includes("Form your independent recommendation");
  const ask = oren || (iris && first);
  const rationale = ask
    ? "A known host can still be the wrong workspace after a long pause."
    : "A brief Wi-Fi drop should not interrupt work on a verified host.";
  return {
    recommendation: ask ? "Confirm every reconnect" : "Resume the verified host",
    rationale,
    answer: { policy: ask ? "ask" : "resume" },
    fieldAdvice: {
      policy: {
        rationale,
        ...(oren && {
          dissent: "Host identity alone doesn’t confirm the active project.",
          optionCritiques: [{ value: "resume", critique: "Also check the workspace path before resuming." }],
        }),
        ...(iris &&
          !first && { changeReason: "The identity check covers the machine-switch case I was worried about." }),
      },
    },
  };
}
const respond: FauxResponseFactory = async (context) => {
  faux.appendResponses([respond]);
  const wire = JSON.stringify(context);
  if (!wire.includes("ephemeral deliberation branch"))
    return fauxAssistantMessage(
      "This is a scripted demo. Explore the simulator and compare the team's reasoning below. No settings will change.",
    );
  await delay(capture ? 5 : 4500);
  return fauxAssistantMessage(JSON.stringify(advice(wire)));
};
faux.setResponses([respond, respond, respond, respond]);
const host = await startHost(tempDir("decision-demo-state-"), tempDir("decision-demo-work-"), faux);
await host.call(null, "task_create", { title: "Remote workspaces · scripted demo" });
for (const name of ["Mira", "Oren", "Iris"]) {
  if (name !== "Mira") await host.call(null, "spawn", { name, message: "" });
  await host.call(name, "task_join", { task: 1 });
}
await send(host, "Mira", "Show me the reconnection trade-off.");
await settled(host);
const server = await serve(host, 0, () => void stop());
async function stop() {
  await host.stop();
  await server.close();
  process.exit(0);
}
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
await host.call("Mira", "elicit", spec);
if (capture) {
  await until(() => host.store.consultations.get(1).phase === "awaiting_decision", "demo ready");
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport: { width: 1380, height: 1000 } });
  await page.goto(server.launch());
  await page.locator('nav button.trajectory[data-name="Mira"]').click();
  await page
    .locator(".log")
    .getByRole("button", { name: /Open workspace/ })
    .click();
  const desk = page.locator("dialog.decision-workspace[open]");
  await desk.locator("iframe").contentFrame().getByText("Reconnected").waitFor();
  await page.evaluate(() => document.fonts.ready);
  await delay(600);
  await desk.locator("iframe").contentFrame().getByLabel("Identity changed").check();
  await desk.locator("iframe").contentFrame().getByText("Paused").waitFor();
  await page.screenshot({ path: "decision-demo.png" });
  await browser.close();
  await stop();
}
console.log(
  "Scripted demo · open Mira, then Open workspace. Press Enter for a fresh launch link. Ctrl-C stops the temporary host.",
);
console.log(server.launch());
process.stdin.on("data", () => console.log(server.launch()));
