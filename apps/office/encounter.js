import "./encounter.css";
import { appearance, wardrobe } from "./avatar.js";
import { portrait } from "./encounter-portrait.js";
import { evidence } from "./encounter-data.js";

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = `en-${cls}`;
  if (text) node.textContent = text;
  return node;
}
function button(label, action, cls) {
  const b = el("button", cls, label);
  b.type = "button";
  b.onclick = action;
  return b;
}
function source(label, ref, cls) {
  if (!window.applePi?.open) return el("span", cls, label);
  const b = button(label + " ↗", () => window.applePi.open(ref), cls);
  b.title = `Open in Apple Pi · ${ref}`;
  return b;
}
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function paper(row, write) {
  const block = el("article");
  const header = el("header");
  header.append(source(row.kind, row.ref, "label"), el("time", null, date.format(new Date(row.at))));
  if (write && row.kind !== "First brief") header.append(button("Discuss", () => write(row), "discuss"));
  const line = row.title.length > 320 ? row.title.slice(0, 320) + "…" : row.title;
  const text = el("p", null, line);
  text.title = line;
  block.append(header, text);
  return block;
}
function lineage(api, people) {
  const peers = el("div", "contacts");
  for (const row of people) {
    const p = api.getPeople().get(row.peer);
    if (!p) continue;
    const chip = el("div", "peer");
    const meet = button(p.name, () => api.meet(p.id), "meet");
    const seed = appearance(p.id, api.getStyle(p.id));
    meet.style.setProperty("--coat", wardrobe(seed).coat);
    meet.title = `Meet ${p.name}`;
    chip.append(source(row.kind, row.ref, "letter"), meet);
    peers.append(chip);
  }
  return peers;
}
function render(content, api, rows, write) {
  const { tools, papers, people } = rows;
  const toolsLine = el("div", "tools");
  if (tools.length) toolsLine.append(el("span", "label", "Recent tools"));
  for (const t of tools) {
    const link = source(t.title, t.ref, "tool");
    link.title = `${date.format(new Date(t.at))} · ${t.ref}`;
    toolsLine.append(link);
  }
  content.replaceChildren();
  if (papers.length) content.append(paper(papers[0], write));
  if (tools.length) content.append(toolsLine);
  const contacts = lineage(api, people);
  if (contacts.childElementCount) content.append(contacts);
  for (const row of papers.slice(1)) content.append(paper(row, write));
  if (!content.childElementCount) content.append(el("p", null, "No recent records to show."));
}
async function draft(person, text, saved, note, send) {
  const ref = saved.ref;
  const message = text.value;
  send.disabled = true;
  text.readOnly = true;
  try {
    const { trajectories } = await window.applePi.state();
    if (!note.isConnected || note.closest("[hidden],[inert]") || text.value !== message || saved.ref !== ref) return;
    const recipient = trajectories.find((t) => t.id === person.id);
    if (recipient?.name !== person.name || recipient.retired_at)
      throw new Error("Recipient changed. Meet again before drafting.");
    window.applePi.draft(message, { to: [recipient.name], refs: ref ? [ref] : [] });
    note.textContent = "Review in Apple Pi. Use keeps this recipient; Append keeps your previous recipients.";
  } catch (err) {
    note.textContent = err.message;
  } finally {
    text.readOnly = false;
    send.disabled = !text.value.trim();
  }
}
function composer(person, saved, back) {
  const page = el("div", "compose");
  const text = el("textarea");
  text.placeholder = `Write to ${person.name}…`;
  text.setAttribute("aria-label", text.placeholder);
  text.value = saved.text;
  const note = el("small");
  note.setAttribute("role", "status");
  const send = button("Draft in Apple Pi ↗", () => draft(person, text, saved, note, send), "action");
  send.disabled = !text.value.trim();
  text.oninput = () => {
    saved.text = text.value;
    send.disabled = !text.value.trim();
    note.textContent = "";
  };
  const buttons = el("footer");
  buttons.append(button("← Profile", back, "back"), send);
  if (saved.ref) {
    const attachment = el("header");
    page.append(attachment);
    attachment.append(
      source(`Attached · ${saved.ref}`, saved.ref, "label"),
      button(
        "Remove",
        () => {
          saved.ref = null;
          attachment.remove();
          note.textContent = "";
          text.focus();
        },
        "discuss",
      ),
    );
  }
  page.append(text, buttons, note);
  return page;
}
function callingCard(byline, api, id) {
  const ref = `agent:${id}`;
  if (!api.find?.(ref)) return;
  const take = button(
    "",
    () => {
      api.carry(api.find(ref));
      update();
    },
    "take",
  );
  function update() {
    const held = api.getBag().some((card) => card.ref === ref);
    take.textContent = held ? "✓ In bag" : "+ Take card";
    take.title = held ? "Put this calling card away" : "Keep this calling card in your bag";
    take.setAttribute("aria-pressed", String(held));
  }
  update();
  byline.append(take);
}
function profile(person, api, saved, now) {
  const page = el("section", "page");
  const info = el("div", "info");
  const desk = api.getDesk(person.id);
  const byline = el("header");
  byline.append(el("span", "state", person.state), source("Agent", `agent:${person.id}`, "label"));
  callingCard(byline, api, person.id);
  const heading = el("h1", null, person.name);
  heading.title = person.name;
  page.append(byline, heading);
  const content = el("div", "content", "Finding recent work…");
  content.setAttribute("role", "region");
  content.setAttribute("aria-label", "Work and contacts at the start of this visit");
  content.tabIndex = 0;
  const actions = el("footer");
  const visit = button("Visit desk →", () => api.visit(person.id), "action");
  actions.append(visit);
  info.append(content, actions);
  if (desk < 0) info.append(el("small", null, "A visit gives them desk 8 for this session."));
  page.append(info);
  const canWrite = window.applePi?.draft && window.applePi.state;
  function write(row) {
    if (row) saved.ref = row.ref;
    info.hidden = true;
    const compose = composer(person, saved, () => {
      compose.remove();
      info.hidden = false;
      writeButton.textContent = saved.text ? "Resume note" : "Write a note";
      writeButton.focus();
    });
    page.append(compose);
    compose.querySelector("textarea").focus();
  }
  const writeButton = button(saved.text ? "Resume note" : "Write a note", () => write(), "back");
  if (canWrite) actions.prepend(writeButton);
  if (window.applePi?.sql) {
    evidence(person.id)
      .then((rows) => {
        if (now()) render(content, api, rows, canWrite && write);
      })
      .catch(() => {
        content.textContent = "Recent work unavailable.";
      });
  } else content.textContent = "Outside Apple Pi · no live work records.";
  return page;
}
function cycle(e) {
  if (e.key !== "Tab") return;
  const items = [...e.currentTarget.querySelectorAll("button:enabled,textarea,[tabindex='0']")].filter(
    (node) => node.getClientRects().length,
  );
  const first = items[0],
    last = items.at(-1);
  if (e.target !== (e.shiftKey ? first : last)) return;
  e.preventDefault();
  (e.shiftKey ? last : first).focus();
}
// Two cuts of the same little valley, like a screen print. The wardrobe
// sets the inks and which bank of the river catches the morning light.
function valley(style) {
  const ns = "http://www.w3.org/2000/svg";
  const art = document.createElementNS(ns, "svg");
  art.setAttribute("viewBox", "0 0 340 480");
  art.setAttribute("preserveAspectRatio", "none");
  art.setAttribute("aria-hidden", "true");
  art.style.transform = `scaleX(${style.part})`;
  function cut(fill, d) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("fill", fill);
    path.setAttribute("d", d);
    art.append(path);
  }
  cut(
    "#fffae6a8",
    "M0 74Q17 74 24 66T50 67Q59 62 66 70T103 77L0 79ZM340 114Q327 114 318 110T302 108Q290 97 276 110T237 117H340Z",
  );
  cut(
    "#54565d",
    "M21 113q8-3 14 3q2-8 12-9q-9 4-11 13q-5-6-15-7M44 126q6-2 10 2q2-5 9-6q-6 3-9 9q-3-4-10-5M57 101q4-2 7 1q3-5 9-5q-6 3-9 8q-3-4-7-4",
  );
  cut("#b9b5a8", "M0 161L17 176L34 172L64 198L89 181L200 226L278 181L292 185L316 156L334 162L340 159V480H0Z");
  cut("#ffeaca", "M302 173L316 156L334 162L340 159V173L328 165L325 171L317 162L315 169L311 167Z");
  cut("#94a8a1", "M0 190L13 196L35 193L79 208L131 253L255 218L287 212L330 194L340 197V480H0Z");
  cut("#fce6b8", "M0 233H340V480H0Z");
  cut("#86acaa", "M0 236L96 239L13 242L200 244L164 239L340 236V249L288 250L340 252V480H0Z");
  cut(
    "color-mix(in srgb, var(--eye), #70a18d 67%)",
    "M0 211C19 228 27 223 37 232S74 243 105 251L32 254L58 257L0 258ZM340 209Q316 214 301 223T254 238L340 242Z",
  );
  cut("#4b7973", "M0 263Q29 276 54 277T116 297Q262 304 340 254V480H0Z");
  cut(
    "#365f60",
    "M340 247L318 251L333 252L312 263L285 268L340 269ZM14 233l-12 33h6l-10 17h31l-11-17h6ZM38 256l-10 23h4l-6 11h23l-7-12h5ZM329 204l-14 35h5l-8 12h31l-10-15h6ZM304 223l-9 22h4l-7 12h22l-7-12h5Z",
  );
  cut("#fff3c8", "M0 241h26l-26 1ZM340 247h-40l40 1ZM30 265h57l-55 2ZM324 255h-48l30 2Z");
  cut("#ffeed0", "M8 219V205L17 197L26 205V219ZM30 223V214L37 208L44 214V223Z");
  cut("#aa654e", "M3 206L16 194H29L37 206H26L17 198L7 206ZM26 215L37 206H45L52 214H43L37 209L31 215Z");
  cut("#755247", "M14 219V210H19V219ZM34 223V217H38V223Z");
  cut(
    "color-mix(in srgb,var(--coat),#20474e 74%)",
    "M0 215Q39 218 62 234L0 227ZM340 264Q321 288 263 290L340 297ZM0 271C39 310 152 278 340 308V480H0Z",
  );
  return art;
}
export function encounter(root, api) {
  const canvas = el("canvas");
  const face = portrait(canvas, api.getReduced);
  const notes = new Map();
  let visit = 0;
  root.setAttribute("role", "dialog");
  root.setAttribute("aria-modal", "true");
  root.onkeydown = cycle;
  root.onclick = (e) => {
    if (e.target === root) api.close();
  };
  return (on, id) => {
    const current = ++visit;
    face.hide();
    root.replaceChildren();
    if (!on) return;
    root.classList.toggle("en-still", api.getReduced());
    const person = api.getPeople().get(id);
    const card = el("div", "card");
    const close = button("×", () => api.close(), "close");
    close.setAttribute("aria-label", "Back to campus");
    card.append(close);
    root.append(card);
    if (!person) {
      card.append(el("p", null, "This colleague is no longer here."));
      return;
    }
    root.setAttribute("aria-label", `Meet ${person.name}`);
    if (!notes.has(id)) notes.set(id, { text: "" });
    const panel = el("div", "scene");
    const seed = appearance(id, api.getStyle(id));
    const style = wardrobe(seed);
    const { coat, accent, eye } = style;
    panel.style.setProperty("--coat", coat);
    panel.style.setProperty("--accent", accent);
    panel.style.setProperty("--eye", eye);
    panel.append(valley(style), canvas, el("span", "wave", "Wave hello"));
    canvas.setAttribute("aria-label", `Portrait of ${person.name} · wave hello`);
    card.append(
      panel,
      profile(person, api, notes.get(id), () => current === visit),
    );
    face.show(seed);
  };
}
