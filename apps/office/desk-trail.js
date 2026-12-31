import { clipping } from "./desk-clippings.js";
import "./desk-trail.css";

// Look up conversation turns, not pages of tool events. Limit what crosses
// the bridge to an address, timestamp and first few lines of displayed prose.
// transcript includes inherited rows only through the recorded fork cut.
const pageSize = 24;
const filters = {
  Messages: "(source='human' OR (source='peer' AND entry->>'$.details.sender' LIKE '%/human'))",
  Replies: "role='assistant'",
};
function query(scope, later) {
  const path = scope === "Messages" ? "'$.content'" : "'$.message.content'";
  return `SELECT seq,entry->>'$.timestamp' AS stamp,
    (SELECT substr(CASE WHEN b.type='text' THEN b.value ELSE b.value->>'$.text' END,1,420)
      FROM json_each(entry,${path}) b
      WHERE (b.type='text' OR (b.type='object' AND b.value->>'$.type'='text'))
       AND (${scope === "Messages" ? "coalesce(b.key,0)=0" : "1"}) LIMIT 1) AS words,
    json_type(entry,'$.details')='object' AND instr(coalesce(entry->>'$.details.sender',''),'/')=0 AS header
    FROM transcript WHERE trajectory_id=? AND ${filters[scope]} AND seq${later ? ">" : "<"}?
      AND ${scope === "Replies" ? "length(trim(words))>0" : "1"}
    ORDER BY seq ${later ? "ASC" : "DESC"} LIMIT ?`;
}
const recent = Number.MAX_SAFE_INTEGER;
function records(saved, id, from = recent, later = false, limit = pageSize) {
  if (saved.scope !== "Stars") return window.applePi.sql(query(saved.scope, later), [id, from, limit]);
  return Array.from(saved.stars.values())
    .filter(({ seq }) => (later ? seq > from : seq < from))
    .sort((x, y) => (later ? x.seq - y.seq : y.seq - x.seq))
    .slice(0, limit);
}
function mark(node, label, title, action, cls) {
  const b = document.createElement("button");
  b.textContent = label;
  b.className = cls;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.onclick = action;
  node.append(b);
  return b;
}
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
function preview(row, pick) {
  const b = document.createElement("button");
  const time = document.createElement("time");
  time.textContent = `${date.format(new Date(row.stamp))}  ·  #${row.seq}`;
  const label = document.createElement("span");
  let words = row.words ?? "";
  if (row.header) words = words.replace(/^From: [^\n]*\n\n/, "");
  label.textContent = words.trim() || "Open entry";
  b.append(time, label);
  b.onclick = () => pick(row.seq);
  b.dataset.seq = row.seq;
  return b;
}
// A spoken address is a link, not proof of a citation. Leave the words
// untouched; only resolve on request, against the exact transcript + entry.
const address = /^entry:([\w.-]+)\/([\w-]+)$/;
function linked(card, body, go, self) {
  const references = new Map();
  for (const match of card.body.matchAll(/^(?:- )?(entry:[\w.-]+\/[\w-]+)((?:\n> [^\n]*)*)$/gm)) {
    if (!references.has(match[1])) references.set(match[1], match[2].slice(1).replace(/^> /gm, ""));
    if (references.size === 8) break;
  }
  if (!references.size) return;
  const links = document.createElement("div");
  links.className = "dk-links";
  for (const [ref, quote] of references) {
    const [, agent, entry] = address.exec(ref);
    const who = agent.length > 20 ? agent.slice(0, 7) + "…" : agent;
    const label = agent === self.id || agent === self.name ? "In this chat" : who;
    mark(links, `↩ ${label} · ${entry}`, `Read ${ref} in context`, () => go(ref, quote), "dk-link-entry");
  }
  body.append(links);
}
function reply(tools, card, cite) {
  // Prefer the author's opening words to a bare heading or a view definition.
  // Never fabricate ellipses or turn rendered controls into a quotation.
  const original = card.body.split(/^```view\s*$/m, 1)[0].trim();
  const opening = original.replace(/^(?:#{1,6} [^\n]+\n+)+/, "");
  const quote = (opening || original)
    .split(/\n\s*\n/)[0]
    .slice(0, 360)
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();
  if (!quote) return;
  mark(tools, "Reply", `Quote in your draft:\n${quote}`, () => cite([card], clipping([card], [quote])), "dk-reply");
}
function toggleStar(node, saved, row, card) {
  const seq = row.seq;
  const star = mark(
    node,
    "",
    "Star",
    () => {
      if (saved.stars.has(seq)) saved.stars.delete(seq);
      else saved.stars.set(seq, { seq, stamp: row.entry.timestamp, words: card.body.slice(0, 420) || card.title });
      paint();
    },
    "dk-star",
  );
  function paint() {
    const on = saved.stars.has(seq);
    star.textContent = on ? "★" : "☆";
    star.title = on ? `Remove star from #${seq}` : `Star #${seq} in this Space until Office closes`;
    star.setAttribute("aria-label", star.title);
    star.setAttribute("aria-pressed", String(on));
  }
  paint();
  node.prepend(star);
}
function origin(scroll, desk, selected) {
  const box = scroll.getBoundingClientRect();
  const found = scroll.querySelector(`.dk-list > article[data-seq="${selected}"]`);
  const visible = (n) => n.getBoundingClientRect().bottom > box.top && n.getBoundingClientRect().top < box.bottom;
  const pick =
    found && visible(found) ? found : Array.from(scroll.querySelectorAll(".dk-list > article")).find(visible);
  if (!pick) return;
  return { seq: Number(pick.dataset.seq), mode: desk.dataset.mode, top: pick.getBoundingClientRect().top - box.top };
}
function push(stack, item) {
  if (!item) return;
  if (stack.at(-1)?.seq === item.seq) stack.pop();
  stack.push(item);
  if (stack.length > 80) stack.shift();
}
export function trail(desk, a, saved, options, search, cite) {
  const scroll = desk.querySelector(".dk-scroll");
  const bar = document.createElement("div");
  bar.className = "dk-way";
  bar.innerHTML = `<button title="Go back" aria-label="Go back">‹</button><button title="Go forward" aria-label="Go forward">›</button>
  <button class="dk-map" title="Browse messages, replies and stars" aria-expanded="false"></button>
  <span role="status"></span><button class="dk-prev">↑ Previous</button><button class="dk-next">Next ↓</button>`;
  const [back, forward, map, status, prev, next] = bar.children;
  const latest = desk.querySelector(".dk-last");
  bar.append(latest);
  const popup = document.createElement("div");
  popup.className = "dk-index";
  popup.hidden = true;
  popup.innerHTML = `<div><button>Messages</button><button>Replies</button><button>Stars</button><button title="Close index" aria-label="Close index">×</button></div><section></section>`;
  const rows = popup.lastElementChild;
  const tabs = Array.from(popup.firstElementChild.children);
  const done = tabs.pop();
  scroll.before(bar, popup);
  let revision = 0;
  function paint() {
    back.disabled = !saved.back.length;
    forward.disabled = !saved.forward.length;
    map.textContent = `${saved.scope} ▾`;
    for (const b of tabs) b.setAttribute("aria-pressed", String(saved.scope === b.textContent));
    const noun = saved.scope.slice(0, -1).toLowerCase();
    prev.title = `Previous ${noun}`;
    next.title = `Next ${noun}`;
  }
  let selected;
  const place = () => origin(scroll, desk, selected);
  function clear() {
    close();
    selected = undefined;
    status.title = status.textContent = "";
  }
  function leave() {
    push(saved.back, place());
    saved.forward = [];
    clear();
    paint();
  }
  function moved(from, hit) {
    if (hit.replay) {
      saved[hit.replay].pop();
      push(hit.replay === "back" ? saved.forward : saved.back, from);
    } else if (from && (from.seq !== hit.seq || from.mode !== desk.dataset.mode)) {
      push(saved.back, from);
      saved.forward = [];
    }
    selected = hit.seq;
    status.title = status.textContent = `#${hit.seq}`;
    paint();
  }
  function close() {
    revision++;
    map.setAttribute("aria-expanded", "false");
    popup.hidden = true;
    rows.replaceChildren();
  }
  function error(e) {
    status.title = status.textContent = e.message;
  }
  async function jump(hit) {
    close();
    status.textContent = "…";
    const request = revision;
    try {
      await search.jump(hit);
    } catch (e) {
      if (revision === request) error(e);
    }
  }
  function boundary(later) {
    const at = place();
    const live = latest.hidden && (selected === undefined || selected !== at?.seq);
    return live ? recent : (at?.seq ?? (later ? -1 : recent));
  }
  async function step(later) {
    close();
    const request = revision;
    const from = boundary(later);
    try {
      const [row] = await records(saved, a.id, from, later, 1);
      if (request !== revision) return;
      if (!row)
        return error(
          Error(later ? "No later " + saved.scope.toLowerCase() : "No earlier " + saved.scope.toLowerCase()),
        );
      await jump({ seq: row.seq, mode: "chat" });
    } catch (e) {
      if (request === revision) error(e);
    }
  }
  function populate(before, list) {
    if (!before) rows.replaceChildren();
    else rows.querySelector(".dk-more")?.remove();
    if (!rows.childElementCount && !list.length)
      rows.textContent =
        saved.scope === "Stars"
          ? "Choose ☆ beside an entry to keep it in this Space until Office closes."
          : `No ${saved.scope.toLowerCase()} yet.`;
    for (const row of list)
      rows.append(
        preview(row, (seq) => {
          map.focus({ preventScroll: true });
          void jump({ seq, mode: "chat" });
        }),
      );
    if (list.length === pageSize) mark(rows, "Earlier…", "Earlier entries", () => open(list.at(-1).seq), "dk-more");
  }
  async function open(before) {
    map.setAttribute("aria-expanded", "true");
    popup.hidden = false;
    const request = ++revision;
    if (!before) rows.textContent = "Reading…";
    try {
      const list = await records(saved, a.id, before);
      if (request !== revision) return;
      populate(before, list);
    } catch (e) {
      if (request === revision) rows.textContent = e.message;
    }
  }
  async function go(ref, quote) {
    const [, owner, key] = address.exec(ref);
    const request = ++revision;
    try {
      const match = await window.applePi.sql(
        `SELECT t.trajectory_id id,t.seq FROM transcript t JOIN trajectories a ON a.id=t.trajectory_id
        WHERE (a.id=? OR a.name=?) AND t.entry_id=? LIMIT 2`,
        [owner, owner, key],
      );
      if (request !== revision) return;
      if (match.length !== 1) throw Error("No unique entry");
      const [{ id, seq }] = match;
      if (id === a.id) await jump({ seq, text: quote, exact: true, mode: "chat" });
      else await options.jumpChat(id, seq);
    } catch (e) {
      if (request === revision) error(e);
    }
  }
  function decorate(row, card, stamp, tools, article) {
    toggleStar(tools, saved, row, card);
    stamp.title += " · Drag to a Dock app";
    stamp.draggable = true;
    stamp.ondragstart = (e) => options.dragCard(e, card);
    if (!article.matches(".dk-talk") || row.entry.details?.sender?.includes("/")) return;
    reply(tools, card, cite);
    linked(card, article.querySelector(".dk-body"), go, a);
  }
  function context(card, node) {
    if (address.test(card.ref))
      mark(node, "In context", `Read ${card.ref} in context`, () => go(card.ref), "dk-context");
  }
  map.onclick = () => (popup.hidden ? open() : close());
  function moveFocus(e) {
    if (popup.hidden || !["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
    const list = Array.from(rows.querySelectorAll("button"));
    if (!list.length) return;
    const current = list.indexOf(e.target);
    const at = {
      Home: 0,
      End: list.length - 1,
      ArrowUp: current < 0 ? list.length - 1 : Math.max(0, current - 1),
      ArrowDown: Math.min(current + 1, list.length - 1),
    };
    e.preventDefault();
    e.stopPropagation();
    list[at[e.key]].focus();
  }
  popup.onkeydown = map.onkeydown = moveFocus;
  desk.addEventListener("focusin", (e) => {
    if (!popup.hidden && !popup.contains(e.target) && e.target !== map) close();
  });
  done.onclick = () => {
    close();
    map.focus();
  };
  for (const tab of tabs)
    tab.onclick = () => {
      saved.scope = tab.textContent;
      paint();
      void open();
    };
  prev.onclick = () => step(false);
  next.onclick = () => step(true);
  back.onclick = () => jump({ ...saved.back.at(-1), replay: "back" });
  forward.onclick = () => jump({ ...saved.forward.at(-1), replay: "forward" });
  desk.addEventListener("pointerdown", (e) => {
    if (!popup.hidden && !popup.contains(e.target) && !bar.contains(e.target)) close();
  });
  desk.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape" && !popup.hidden) {
        e.stopPropagation();
        e.preventDefault();
        done.click();
      }
    },
    true,
  );
  paint();
  function switchTo(mode) {
    const at = place();
    if (!at || at.mode === mode || (latest.hidden && at.seq !== selected)) return false;
    if (
      mode !== "all" &&
      !scroll.querySelector(`.dk-list > article[data-seq="${at.seq}"].${mode === "chat" ? "dk-talk" : "dk-command"}`)
    )
      return false;
    void jump({ seq: at.seq, mode });
    return true;
  }
  return { place, moved, leave, clear, close, jump, decorate, context, switchTo };
}
