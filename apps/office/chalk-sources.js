import { node, button, modal, primary, palette, papers } from "./chalk-view.js";

function catalog(api) {
  const bag = api.getBag(),
    pins = api.getPins("forum");
  const entries = new Map();
  for (const group of [bag, pins, ...Object.values(api.getData())]) {
    if (!Array.isArray(group)) continue;
    for (const c of group) if (c.ref && c.ref.length <= 2048 && c.kind?.length <= 64) entries.set(c.ref, c);
  }
  return { bag, pins, all: [...entries.values()] };
}
function excerpt(card, api) {
  const panel = node("section", "excerpt");
  const hint = card.local ? "Local reading · not a citation" : card.kind;
  panel.append(node("small", "stamp", hint), node("h3", "head", card.title), node("code", "reference", card.ref));
  const warning = api.getData().errors?.[card.kind];
  if (warning) panel.append(node("b", null, warning));
  panel.append(node("p", null, card.subtitle), node("div", "quote", card.body));
  return panel;
}
export function sources(root, api, place) {
  return () => {
    const { bag, pins, all } = catalog(api),
      picked = new Map();
    const { d, body, foot } = modal(root, "Bring evidence", () => {});
    d.classList.add("ck-catalog");
    const query = node("input", "field"),
      scope = node("select", "field"),
      row = node("div", "row");
    query.type = "search";
    query.placeholder = "Title, words or reference";
    query.setAttribute("aria-label", "Search evidence");
    scope.setAttribute("aria-label", "Source");
    scope.add(new Option(`All papers · ${all.length}`, "*"));
    scope.add(new Option(`Bag · ${bag.length}`, "@bag"));
    scope.add(new Option(`Forum table · ${pins.length}`, "@pins"));
    for (const kind of [...new Set(all.map((c) => c.kind))].sort((a, b) => a.localeCompare(b)))
      scope.add(new Option(kind, kind));
    const grid = node("div", "browse"),
      list = node("div", "results"),
      preview = node("div", "preview");
    row.append(query, scope);
    grid.append(list, preview);
    body.append(row, grid);
    const action = primary(
      button("Place on board", () => {
        d.close();
        place([...picked.values()]);
      }),
    );
    const hint = node("small", "hint", "Only titles and references go on the board.");
    foot.append(hint, action);
    function count() {
      action.disabled = !picked.size;
      action.ariaLabel =
        action.title =
        action.textContent =
          picked.size ? `Place ${picked.size} on board` : "Place on board";
    }
    function result(c) {
      const line = node("div", "result");
      const check = node("input");
      check.type = "checkbox";
      check.checked = picked.has(c.ref);
      check.setAttribute("aria-label", `Include ${c.title}`);
      const read = button(c.title, () => {
        show();
        check.click();
      });
      read.title = `${c.title} · ${c.ref}`;
      read.prepend(node("small", "stamp", c.local ? "Local reading" : c.kind));
      function show() {
        preview.replaceChildren(excerpt(c, api));
        list.querySelector("[aria-current]")?.removeAttribute("aria-current");
        read.setAttribute("aria-current", "true");
      }
      check.onchange = () => {
        if (check.checked && picked.size >= 24) {
          check.checked = false;
          hint.textContent = "Place up to 24 papers at once.";
          return;
        }
        if (check.checked) picked.set(c.ref, c);
        else picked.delete(c.ref);
        count();
        show();
      };
      check.onfocus = read.onfocus = show;
      read.onmouseenter = show;
      line.append(check, read);
      return line;
    }
    function filter() {
      const value = scope.value,
        group = value === "@bag" ? bag : pins;
      if (value === "*") return all;
      if (value === "@bag" || value === "@pins") return all.filter((c) => group.some((v) => v.ref === c.ref));
      return all.filter((c) => c.kind === value);
    }
    function search() {
      const terms = query.value.toLowerCase().trim().split(/\s+/);
      const rows = filter().filter((c) => {
        const text = [c.title, c.ref, c.body, c.subtitle, c.kind].join(" ").toLowerCase();
        return terms.every((t) => text.includes(t));
      });
      list.replaceChildren(...rows.map(result));
      list.scrollTop = 0;
      if (rows.length) preview.replaceChildren(excerpt(rows[0], api));
      else {
        preview.replaceChildren();
        list.append(
          node(
            "p",
            null,
            all.length
              ? "No matches."
              : "No office papers available yet. Carry a paper from a reading room and return.",
          ),
        );
      }
    }
    query.oninput = scope.onchange = search;
    search();
    count();
    d.showModal();
    query.focus();
  };
}
function reference(source, api, body) {
  const current = api.find(source.ref);
  const box = node("section", "cite");
  box.append(
    node("small", "stamp", source.local ? "Local reading · not a citation" : "Title when placed"),
    node("strong", null, source.title),
    node("code", "reference", source.ref),
  );
  const row = node("div", "row");
  if (!source.local && window.applePi?.open) row.append(button("Open source ↗", () => window.applePi.open(source.ref)));
  if (current) {
    const details = node("details");
    details.append(node("summary", null, "Current office excerpt"), excerpt(current, api));
    box.append(details);
    const take = button("", () => {
      api.carry(current);
      refresh();
    });
    function refresh() {
      const held = api.getBag().some((c) => c.ref === source.ref);
      take.textContent = held ? "Remove from bag" : "Carry source";
      take.setAttribute("aria-label", take.textContent);
    }
    refresh();
    row.append(take);
  }
  box.append(row);
  body.append(box);
}
const relations = ["related", "supports", "disputes"];
function relationPicker(item) {
  const row = node("div", "row");
  for (const value of relations) {
    const b = button(value, () => {
      item.relation = value;
      refresh();
    });
    row.append(b);
  }
  function refresh() {
    [...row.children].forEach((b, i) => b.setAttribute("aria-pressed", String(relations[i] === item.relation)));
  }
  refresh();
  return row;
}
export function write(root, api, original, submit, done) {
  const item = { ...original },
    edge = item.type === "link";
  const { d, body, foot } = modal(root, edge ? "Connection" : item.source ? "Annotate evidence" : "Note", done);
  if (item.source) reference(item.source, api, body);
  const text = node(edge ? "input" : "textarea", "field");
  text.value = item.text;
  text.maxLength = edge ? 80 : 2000;
  text.placeholder = edge ? "Short label (optional)" : "What do you want to remember?";
  text.setAttribute("aria-label", edge ? "Connection label" : "Note text");
  const colors = node("div");
  function color(c) {
    item.color = c;
    text.style.backgroundColor = c;
    colors.replaceChildren(palette(papers, c, color));
  }
  if (edge) body.append(relationPicker(item));
  else {
    color(item.color);
    body.append(colors);
  }
  body.append(text);
  const save = primary(
    button("Done", () => {
      item.text = text.value;
      submit(item);
      d.close();
    }),
  );
  foot.append(node("small", "hint", "⌘ / Ctrl + Enter to finish"), save);
  text.oninput = () => {
    save.disabled = !edge && !item.source && !text.value.trim();
  };
  text.oninput();
  text.onkeydown = (e) => {
    if (e.key === "Enter" && (edge || e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      save.click();
    }
  };
  d.showModal();
  text.focus();
}
