import "./telescope-work.css";
import { el, button } from "./panes.js";
import { germination } from "./germination.js";
import { openable, readable, readSource } from "./sources-library.js";
import { atlas, label, other, trace } from "./telescope-work-graph.js";
import { scope } from "./telescope-work-scope.js";

const shell = `<section class="tw-field">
  <div class="tw-heading"><div><h2>Idea constellations</h2><div class="tw-stats"></div></div>
   <div class="tw-controls"><button class="tw-out" aria-label="Zoom out">−</button><button class="tw-fit" title="Fit the entire chart · Home">Fit</button><button class="tw-in" aria-label="Zoom in">+</button></div>
  </div>
  <div class="tw-frame"><canvas class="tw-dial" aria-hidden="true"></canvas>
   <canvas class="tw-map" tabindex="0" aria-label="Graph of workspace ideas. Drag or use arrow keys to pan, scroll or press plus and minus to zoom. Use Index to select any record."></canvas>
   <div class="tw-target"></div></div>
  <div class="tw-caption"><div><b>✦</b> Latest <i>✦</i> Earlier <em>✦</em> Source</div><div><i>━━</i> Cites <i>┄┄</i> Revision <em>━━</em> Link</div></div>
</section>
<aside class="tw-sidebar" aria-label="Inspect a record">
  <div class="tw-nav"><button class="tw-back">← Back</button><button class="tw-index" title="Find an idea or source · /">Index</button><button class="tw-reload" aria-label="Refresh atlas" title="Refresh atlas">↻</button></div>
  <section class="tw-lookup" hidden><input type="search" class="tw-search" autocomplete="off" aria-label="Find an idea or reference" placeholder="Title, author or reference…"><div class="tw-matches"></div></section>
  <article class="tw-inspect" tabindex="0" aria-label="Selected record"></article>
</aside>`;
const dim = (text) => el("div", "tw-dim", text);
function describe(node) {
  const card = node.card;
  if (!card) return node.ref;
  return [card.archived && "Archived", card.head ? "Latest" : "Earlier", card.author, "@" + card.revision]
    .filter(Boolean)
    .join(" · ");
}
function entry(node, go, bearing, reason) {
  const b = button("", () => go(node), "tw-entry");
  b.title = node.ref;
  if (bearing) b.append(el("span", "tw-label", bearing));
  b.append(el("strong", "", node.title), dim(describe(node)));
  if (reason) b.append(dim(reason));
  return b;
}
function find(q, graph, select) {
  const input = q("search"),
    results = q("matches"),
    index = q("index");
  function list() {
    const words = input.value.trim().toLowerCase().split(/\s+/);
    const matches = [];
    for (const n of graph.nodes.values()) {
      const text = `${n.title} ${n.ref} ${n.card?.author || ""}`.toLowerCase();
      if (words.every((w) => text.includes(w))) matches.push(n);
    }
    results.replaceChildren(
      dim(`${matches.length} matches${matches.length > 150 ? " · first 150" : ""}`),
      ...matches.slice(0, 150).map((n) => entry(n, select)),
    );
    results.scrollTop = 0;
  }
  function toggle(show) {
    q("lookup").hidden = !show;
    q("inspect").hidden = show;
    index.textContent = show ? "Close index" : "Index";
    index.setAttribute("aria-expanded", String(show));
    if (show) {
      list();
      input.focus();
      input.select();
    }
  }
  input.oninput = list;
  input.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) results.querySelector("button")?.click();
  };
  index.onclick = () => toggle(q("lookup").hidden);
  return toggle;
}
function excerpt(node) {
  const card = node.card;
  const area = el("div", "tw-excerpt");
  if (card) {
    const text = card.summary || card.body;
    area.textContent = text.length > 260 ? text.slice(0, 260) + "…" : text;
    if (card.body !== text || text.length > 260) {
      const more = button("Read edition", () => {
        area.classList.add("tw-body");
        area.textContent = card.body;
        if (card.excerpt) area.append(dim("Excerpt · open original for full text"));
      });
      area.append(more);
    }
  } else if (readable(node.ref)) {
    area.append(
      button(node.ref.startsWith("file:") ? "Read file" : "Read record", async () => {
        area.textContent = "Reading…";
        try {
          const source = await readSource(node.ref);
          area.classList.add("tw-body");
          area.replaceChildren(dim(source.subtitle), el("div", "", source.body || "No text on this record."));
        } catch (err) {
          area.textContent = err.message;
        }
      }),
    );
  } else area.textContent = "Reference only · content not loaded.";
  return area;
}
function tools(node, api, begin) {
  const bar = el("div", "tw-tools");
  if (begin) bar.append(button("Trace from here", begin, "tw-trace"));
  if (openable(node.ref) && window.applePi?.open) bar.append(button("Original ↗", () => window.applePi.open(node.ref)));
  if (node.card) {
    const carry = button("", () => {
      api.carry(node.card);
      sync();
    });
    function sync() {
      carry.textContent = api.getBag().some((c) => c.ref === node.ref) ? "Put away" : "Carry";
    }
    sync();
    bar.append(carry);
  }
  return bar;
}
function chain(path, start, go, end) {
  const group = el("div", "tw-route");
  const summary =
    path.length > 1 ? `Shortest trail · ${path.length - 1} ${path.length === 2 ? "hop" : "hops"}` : "Trace";
  const row = el("div", "tw-heading");
  row.append(el("span", "tw-label", summary), button("End trace", end));
  group.append(row);
  if (path.length < 2) {
    group.append(
      el("strong", "", start.title),
      dim(describe(start)),
      dim(path.length ? "Pick another star here or in the index." : "No path to this selection in the sample."),
    );
    return group;
  }
  for (const [i, { node, edge }] of path.entries()) {
    const how = edge ? label(edge, path[i - 1].node) : "Start";
    group.append(entry(node, go, how, edge?.relation === "record" ? edge.reason : ""));
  }
  group.append(dim("Shortest by number of steps, in either direction. A shared reference is not an endorsement."));
  return group;
}
function evidence(node, go, chart) {
  const group = el("div", "tw-evidence");
  const heading = el("div", "tw-heading");
  heading.append(el("div", "tw-label", `Connections · ${node.edges.length}`));
  if (node.card && chart.sources.length) {
    const toggle = button("", () => {
      chart.toggle();
      sync();
    });
    function sync() {
      toggle.setAttribute("aria-pressed", String(chart.expanded));
      toggle.textContent = chart.expanded ? "Hide sources" : chart.sources.length > 16 ? "Map first 16" : "Map sources";
    }
    if (chart.sources.length > 16) toggle.title = "Plot up to 16 sources, most connected first";
    sync();
    heading.append(toggle);
  }
  group.append(heading);
  if (!node.edges.length) group.append(dim("No connections in this sample."));
  for (const e of node.edges)
    group.append(entry(other(e, node), go, label(e, node), e.relation === "record" ? e.reason : ""));
  group.append(
    dim(
      "Sample: up to 64 active and 12 archived ideas, five editions each, 128 citations and 16 recorded idea links per edition. Positions are illustrative.",
    ),
  );
  return group;
}
function browse(q, api, graph, first) {
  const article = q("inspect"),
    history = [],
    index = find(q, graph, choose),
    chart = scope(q, graph, choose);
  let current = first,
    start,
    path = [];
  function show(focus = true, reveal = false) {
    index(false);
    const n = current;
    q("back").disabled = !history.length;
    chart.show(n, path);
    article.replaceChildren();
    if (start)
      article.append(
        chain(
          path,
          start,
          (node) => choose(node, true),
          () => pin(null),
        ),
      );
    article.append(
      el("div", "tw-label", n.card ? "Idea edition" : "Source"),
      el("h3", "", n.title),
      el("code", "", n.ref),
    );
    if (n.card) article.append(dim(describe(n)));
    article.append(tools(n, api, start ? null : () => pin(n)), excerpt(n), evidence(n, choose, chart));
    article.scrollTop = reveal ? article.querySelector(".tw-route").offsetHeight : 0;
    if (focus) article.focus({ preventScroll: true });
  }
  function pin(n) {
    start = n;
    path = n ? trace(n, n) : [];
    show();
  }
  function choose(node, inspect = false) {
    if (node !== current) {
      history.push(current);
      api.sound("trace");
    }
    current = node;
    if (start && !inspect) path = trace(start, node);
    show(true, inspect);
  }
  q("back").onclick = () => {
    if (!history.length) return;
    current = history.pop();
    path = start ? trace(start, current) : [];
    show();
  };
  function key(e) {
    if (e.key === "/" && e.target !== q("search")) {
      e.preventDefault();
      index(true);
    }
    if (e.key !== "Escape" || (q("lookup").hidden && !start)) return;
    e.preventDefault();
    if (q("lookup").hidden) pin(null);
    else {
      index(false);
      q("index").focus();
    }
  }
  show(false);
  return {
    key,
    stop: () => chart.stop(),
    get ref() {
      return current.ref;
    },
  };
}
export function work(root, api) {
  const q = (cls) => root.querySelector(".tw-" + cls);
  let generation = 0,
    session,
    ref;
  function stop() {
    generation++;
    root.onkeydown = null;
    if (session) {
      ref = session.ref;
      session.stop();
      session = null;
    }
  }
  async function load() {
    stop();
    const id = generation;
    const message = el("div", "tw-message", "Reading workspace ideas…");
    message.role = "status";
    root.replaceChildren(message);
    const data = await germination();
    if (id !== generation) return;
    if (!data.cards.length) {
      message.replaceChildren(
        el("h2", "", "Idea constellations"),
        dim(data.error || "No workspace ideas yet. Publish an idea to light the first star."),
        button("Refresh", load),
      );
      return;
    }
    root.innerHTML = shell;
    const graph = atlas(data),
      count = data.cards.filter((c) => c.head).length;
    const total = (n, label) => n + " " + label + (n === 1 ? "" : "s");
    q("stats").textContent = [
      total(count, "idea"),
      total(data.cards.length, "edition"),
      total(graph.nodes.size - data.cards.length, "source"),
    ].join(" · ");
    q("reload").onclick = load;
    session = browse(q, api, graph, graph.nodes.get(ref) ?? graph.stars[0]);
    root.onkeydown = session.key;
    q("map").focus({ preventScroll: true });
  }
  return (on) => {
    if (on) void load();
    else {
      stop();
      root.replaceChildren();
    }
  };
}
