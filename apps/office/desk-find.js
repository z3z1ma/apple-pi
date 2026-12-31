import { locateQuote } from "./marginalia.js";

// The index covers more than the conversation. Intersect it with the fork cut
// and *displayable* message parts before ranking. No raw JSON, model reasoning,
// attachment payload or private tool argument is an excerpt or even a hit.
const page = 32;
const search = `WITH parts AS (
 SELECT e.seq, b.key, e.type='custom_message' AND coalesce(b.key,0)=0 AND json_type(e.entry,'$.details')='object' AND instr(coalesce(e.entry->>'$.details.sender',''),'/')=0 AS stripHeader,
 CASE WHEN b.type='text' THEN b.value
      WHEN b.type='object' AND b.value->>'type'='text' THEN b.value->>'text'
      WHEN b.type='object' AND b.value->>'type'='toolCall' AND b.value->>'name' IN ('bash','pipe','monitor')
           THEN b.value->>'$.arguments.command' END AS body,
 CASE WHEN b.type='object' AND b.value->>'type'='toolCall' THEN 'Commands'
      WHEN e.role='toolResult' THEN 'Output' WHEN e.role='assistant' THEN 'Replies'
      ELSE 'Messages' END AS kind
 FROM entry_text JOIN entries e ON e.rowid=entry_text.rowid
 JOIN lineage l ON e.trajectory_id=l.ancestor_id AND (l.through_seq IS NULL OR e.seq<=l.through_seq)
 JOIN json_each(e.entry,CASE WHEN e.type='custom_message' THEN '$.content' ELSE '$.message.content' END) b
 WHERE entry_text MATCH ? AND l.trajectory_id=? AND e.seq<=?
 AND (e.role IN ('assistant','user','toolResult') OR e.type='custom_message')
 AND (e.type!='custom_message' OR coalesce(b.key,0)=0 OR NOT coalesce(json_array_length(e.entry,'$.details.attachments'),0))
), hits AS (
 SELECT seq,kind,min(coalesce(key,0)) AS part FROM parts
 WHERE instr(lower(CASE WHEN stripHeader AND body GLOB 'From: *' AND instr(body,char(10))>0
    AND substr(body,instr(body,char(10))+1,1)=char(10) THEN substr(body,instr(body,char(10))+2) ELSE body END),lower(?))
    AND (?='All' OR kind=?)
 GROUP BY seq
) SELECT seq,kind,count(*) OVER() AS total FROM hits ORDER BY seq DESC LIMIT ${page} OFFSET ?`;

function match(article, { text, kind, exact }) {
  const tool = { Output: "details", Commands: ".dk-shell" }[kind];
  const selector = tool ? `.dk-body > ${tool} > pre` : ".dk-body > .dk-words";
  const needle = text.toLowerCase();
  for (const raw of article.querySelectorAll(selector)) {
    const body = raw.textContent;
    const at = exact ? body.indexOf(text) : body.toLowerCase().indexOf(needle);
    if (at < 0) continue;
    if (tool) raw.parentNode.open = true;
    if (!raw.getClientRects().length) {
      const { range } = locateQuote(
        raw.previousElementSibling,
        { quote: body.slice(at, at + text.length), start: at },
        body,
      );
      if (range?.getClientRects().length) return range;
      // A URL, Markdown syntax or a view definition isn't printed verbatim.
      // Use the original, not a possibly unrelated label from a live view.
      article.querySelector(".dk-raw")?.click();
    }
    const range = document.createRange();
    range.setStart(raw.firstChild, at);
    range.setEnd(raw.firstChild, Math.min(at + text.length, body.length));
    return range;
  }
}

// Highlight without splitting text nodes in a live host component. Stay on
// that passage through late typesetting, never against a reader gesture.
function spotlight(scroller, article, hit) {
  const input = new AbortController();
  let follow = true;
  article.classList.add("dk-found");
  const position = () => hit.top ?? scroller.clientHeight / 4;
  const place = () => {
    if (!article.offsetHeight) return;
    const range = hit.text ? match(article, hit) : null;
    if (range && window.Highlight) CSS.highlights.set("desk-match", new Highlight(range));
    if (!follow) return;
    const pre = range?.startContainer.parentElement.closest("pre");
    if (pre)
      pre.scrollTop += range.getBoundingClientRect().top - pre.getBoundingClientRect().top - pre.clientHeight / 3;
    const top = (range ?? article).getBoundingClientRect().top;
    scroller.scrollTop += top - scroller.getBoundingClientRect().top - position();
  };
  const resize = new ResizeObserver(place);
  const mutations = new MutationObserver(place);
  function release() {
    follow = false;
    resize.disconnect();
    mutations.disconnect();
    input.abort();
  }
  for (const event of ["pointerdown", "wheel", "touchstart", "keydown"])
    scroller.addEventListener(event, release, { passive: true, capture: true, signal: input.signal });
  resize.observe(scroller.querySelector(".dk-list"));
  mutations.observe(article, { childList: true, subtree: true });
  place();
  return () => {
    release();
    article.classList.remove("dk-found");
    CSS.highlights?.delete("desk-match");
  };
}

function mayHandle(desk, event) {
  if (event.defaultPrevented || event.isComposing || event.altKey || !(event.metaKey || event.ctrlKey)) return false;
  if (desk.closest("[hidden],[inert]") || document.querySelector("dialog[open]")) return false;
  if (event.target.closest?.("[data-apple-pi-part],.xterm")) return false;
  return !desk.closest(".os-pane:not(.os-front)");
}
export function threadFind(desk, id, locate) {
  const get = (q) => desk.querySelector(q);
  const trigger = get(".dk-search"),
    scroller = get(".dk-scroll");
  const bar = document.createElement("div");
  bar.className = "dk-findbar";
  bar.hidden = true;
  bar.innerHTML = `<select aria-label="Where to find"><option>All</option><option>Messages</option><option>Replies</option><option>Commands</option><option>Output</option></select>
    <input type="search" placeholder="Find words or #123" aria-label="Find in thread or go to entry number" maxlength="240" autocomplete="off" spellcheck="false">
    <span role="status"></span>
    <button title="Newer match (Shift + Enter)" aria-label="Newer match">↓</button><button title="Older match (Enter)" aria-label="Older match">↑</button>
    <button title="Close Find (Escape)" aria-label="Close Find">×</button>`;
  desk.querySelector("main").prepend(bar);
  const [scope, field, status, newer, older, done] = bar.children;
  let index,
    hits,
    offset,
    through,
    timer,
    clear,
    revision = 0;
  function invalidate() {
    clearTimeout(timer);
    revision++;
    clear?.();
    clear = undefined;
  }
  function label(text, disabled = true) {
    status.title = status.textContent = text;
    newer.disabled = older.disabled = disabled;
  }
  function reset() {
    invalidate();
    hits = [];
    index = -1;
    through = Number.MAX_SAFE_INTEGER;
    offset = -1;
    label("");
  }
  async function lookup(text, next) {
    const start = Math.floor(next / page) * page;
    if (start === offset) return hits[next - start];
    const phrase = `"${text.replaceAll('"', '""')}"*`;
    const request = revision;
    const rows = await window.applePi.sql(search, [phrase, id, through, text, scope.value, scope.value, start]);
    if (request !== revision || !rows.length) return;
    if (!start) through = rows[0].seq;
    hits = rows;
    offset = start;
    return hits[next - start];
  }
  async function reveal(hit, active, next) {
    const article = await locate(hit, active);
    if (!active()) return;
    if (!article) return label("Not found");
    clear = spotlight(scroller, article, hit);
    if (!hit.text) return label(`#${hit.seq}`);
    index = next;
    label(`${index + 1} of ${hit.total}`, hit.total === 1);
  }
  function advance(direction) {
    if (index < 0) return 0;
    const total = hits[0].total;
    return (index + direction + total) % total;
  }
  async function step(direction = 1) {
    invalidate();
    const text = field.value.trim();
    if (!text) return label("");
    if (!/[\p{L}\p{N}]/u.test(text)) return label("Add a word");
    const request = revision;
    const active = () => request === revision && desk.isConnected;
    const direct = /^#\d+$/.test(text);
    const next = advance(direction);
    label("Finding…");
    try {
      const result = direct ? { seq: Number(text.slice(1)) } : await lookup(text, next);
      if (!active()) return;
      if (!result) return label("No matches");
      await reveal({ ...result, text: direct ? "" : text }, active, next);
    } catch (error) {
      if (active()) label(`Find failed: ${error.message}`);
    }
  }
  function change() {
    reset();
    if (field.value.trim()) timer = setTimeout(() => void step(), 300);
  }
  function open() {
    if (desk.classList.contains("dk-writing")) get(".dk-grow").click();
    if (desk.classList.contains("dk-expanded")) get(".dk-info").click();
    trigger.setAttribute("aria-expanded", "true");
    bar.hidden = false;
    field.focus({ preventScroll: true });
    field.select();
  }
  function close() {
    reset();
    trigger.setAttribute("aria-expanded", "false");
    bar.hidden = true;
  }
  function keys(e) {
    if (!mayHandle(desk, e)) return;
    if (e.key.toLowerCase() === "f") open();
    else if (e.key.toLowerCase() === "g" && !bar.hidden) void step(e.shiftKey ? -1 : 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
  reset();
  trigger.onclick = open;
  done.onclick = () => {
    close();
    trigger.focus({ preventScroll: true });
  };
  field.oninput = scope.onchange = change;
  field.onkeydown = (e) => {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    void step(e.shiftKey ? -1 : 1);
  };
  newer.onclick = () => step(-1);
  older.onclick = () => step();
  bar.onkeydown = (e) => {
    if (e.key !== "Escape" || e.isComposing) return;
    e.stopPropagation();
    e.preventDefault();
    done.click();
  };
  return {
    async jump(hit) {
      close();
      const request = revision;
      const active = () => request === revision && desk.isConnected;
      const article = await locate(hit, active);
      if (!active()) return;
      if (!article) throw Error("Not found");
      clear = spotlight(scroller, article, hit);
    },
    start: () => document.addEventListener("keydown", keys),
    stop() {
      close();
      document.removeEventListener("keydown", keys);
    },
    close,
  };
}
