import "./tea.css";
import { createLetter } from "./tea-letter.js";
import { teas, sample } from "./tea-porcelain.js";
import { service } from "./tea-service.js";

// The roster is a page, not a live leaderboard. Never move an addressee
// under the reader's pointer. Recheck the stable ID before opening a letter.
function directory(root, api, write) {
  const search = root.querySelector("input"),
    list = root.querySelector(".tea-names"),
    note = root.querySelector(".tea-count");
  let selected;
  function choose({ id, name }, button) {
    const person = api.getPeople().get(id);
    if (!person || person.name !== name) {
      note.textContent = "Agent unavailable. Refresh the list.";
      return;
    }
    selected = button;
    write(person);
  }
  function display() {
    const text = search.value.trim().toLowerCase(),
      people = api.getPeople();
    list.replaceChildren();
    for (const person of people.values()) {
      if (!`${person.name} ${person.id}`.toLowerCase().includes(text)) continue;
      const button = document.createElement("button"),
        name = document.createElement("span"),
        id = document.createElement("small");
      name.textContent = person.name;
      id.textContent = person.id.slice(0, 8);
      button.title = person.id;
      button.append(name, id);
      button.onclick = () => choose(person, button);
      list.append(button);
    }
    const n = list.childElementCount;
    note.textContent = n
      ? `${n} ${n === 1 ? "agent" : "agents"}`
      : people.size
        ? "No matching agents"
        : "No agents in the directory";
    list.scrollTop = 0;
  }
  search.oninput = display;
  root.querySelector(".tea-refresh").onclick = display;
  return (restore) => {
    if (restore && selected?.isConnected) {
      selected.focus();
      return;
    }
    display();
    search.focus();
  };
}
function teaMenu(group, table) {
  let current;
  for (const tea of teas) {
    const button = document.createElement("button"),
      title = document.createElement("strong"),
      note = document.createElement("small");
    title.textContent = tea.name;
    note.textContent = tea.note;
    button.append(sample(tea), title, note);
    button.setAttribute("aria-pressed", "false");
    button.onclick = () => {
      current?.setAttribute("aria-pressed", "false");
      current = button;
      button.setAttribute("aria-pressed", "true");
      table.prepare(tea);
    };
    group.append(button);
  }
  group.firstElementChild.click();
  return () => current;
}
function openTable(root, api) {
  root.innerHTML = `<div class="tea-ritual">
 <div class="tea-window">
 <canvas class="tea-valley" role="img" aria-label="Iron kettle and two maple cups overlooking Mistfall’s terraced hills"></canvas>
 <div class="tea-caption"><span class="tea-progress" role="status"></span><button class="tea-sip" hidden>Sip</button></div>
 </div>
 <div class="tea-fold">
 <header><span class="tea-stamp" aria-hidden="true"></span>Mistfall Tea<button class="tea-close" aria-label="Leave the teahouse">×</button></header>
 <section class="tea-menu"><h2>Tea for two</h2>
 <p>Steep a pot, revisit an exchange and write a letter to one agent.</p>
 <div class="tea-teas" role="group" aria-label="Tea leaves"></div>
 <button class="tea-pour">Pour for two</button>
 <button class="tea-skip">Straight to letters →</button>
 </section>
 <section class="tea-directory" hidden><h2>Write to…</h2><p>Choose an agent to read recent correspondence. No one is called here.</p>
 <input type="search" placeholder="Find by name or ID" aria-label="Find an agent by name or ID" autocomplete="off" />
 <div class="tea-roll"><span class="tea-count" role="status"></span><button class="tea-refresh">Refresh</button></div>
 <div class="tea-names"></div>
 <button class="tea-again">← Tea menu</button>
 </section></div></div><div class="tea-post" hidden></div>`;
  const q = (name) => root.querySelector(`.tea-${name}`);
  const ritual = q("ritual"),
    post = q("post"),
    pour = q("pour"),
    skip = q("skip"),
    sip = q("sip"),
    group = q("teas");
  const table = service(q("valley"), api, notify),
    chosen = teaMenu(group, table);
  const letter = createLetter({ ...api, returnToTable });
  const agents = directory(q("directory"), api, write);
  let phase;
  function notify(state) {
    phase = state;
    const ready = state === "ready" || state === "empty";
    const label = chosen().querySelector("strong").textContent;
    q("progress").textContent = {
      menu: table.reduced() ? "Tap the kettle to pour" : "Tap the kettle · drag up to pour faster",
      pouring: "Filling both cups…",
      steeping: `${label} · steeping…`,
      ready: `${label} · sip from the blue cup`,
      empty: `${label} · last sip`,
    }[state];
    if (state === "empty" && document.activeElement === sip)
      (q("directory").hidden ? skip : q("directory").querySelector("input")).focus();
    sip.hidden = state !== "ready";
    for (const option of group.children) option.disabled = state !== "menu";
    pour.textContent = ready
      ? "Choose new tea"
      : { menu: "Pour for two", pouring: "Pouring…", steeping: "Steeping…" }[state];
    q("menu").classList.toggle("tea-ready", ready);
    pour.setAttribute("aria-disabled", String(!ready && state !== "menu"));
    skip.textContent = ready ? "Write a letter →" : "Straight to letters →";
  }
  function pick(on) {
    q("menu").hidden = on;
    q("directory").hidden = !on;
    q("fold").scrollTop = 0;
    if (on) agents(false);
    else (phase === "menu" ? chosen() : skip).focus();
  }
  function write(person) {
    table.show(false);
    ritual.hidden = true;
    post.hidden = false;
    api.sound("paper");
    letter.open(post, person);
  }
  function returnToTable() {
    letter.close();
    post.hidden = true;
    ritual.hidden = false;
    table.show(true);
    agents(true);
  }
  function reset() {
    notify("menu");
    chosen().click();
    chosen().focus({ preventScroll: true });
  }
  pour.onclick = () => {
    if (pour.getAttribute("aria-disabled") === "true") return;
    if (phase === "menu") table.pour();
    else reset();
  };
  skip.onclick = () => pick(true);
  sip.onclick = table.sip;
  q("close").onclick = api.close;
  q("again").onclick = () => pick(false);
  root.onkeydown = (e) => {
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    e.preventDefault();
    if (!post.hidden) {
      if (!letter.back()) returnToTable();
    } else if (!q("directory").hidden) pick(false);
    else api.close();
  };
  return (on) => {
    root.hidden = !on;
    if (!on) {
      table.show(false);
      letter.close();
      return;
    }
    ritual.hidden = false;
    post.hidden = true;
    q("menu").hidden = false;
    q("directory").hidden = true;
    q("fold").scrollTop = 0;
    ritual.scrollTop = 0;
    q("directory").querySelector("input").value = "";
    reset();
    table.show(true);
  };
}
export function tea(root, api) {
  let show;
  return (on) => {
    if (on) show ??= openTable(root, api);
    show?.(on);
  };
}
