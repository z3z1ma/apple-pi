import { appearance, wardrobe } from "./avatar.js";
import { chart } from "./spotlight-chart.js";
import { fold } from "./spotlight-catalog.js";

export function el(tag, name, text) {
  const node = document.createElement(tag);
  if (name) node.className = `sp-${name}`;
  if (text) node.textContent = text;
  return node;
}
export function button(label, action, name) {
  const b = el("button", name, label);
  b.type = "button";
  b.onclick = action;
  return b;
}
const strokes = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  place: "M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0ZM14.5 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0",
  experience: "M12 2l2.7 7.3L22 12l-7.3 2.7L12 22l-2.7-7.3L2 12l7.3-2.7Z",
  paper: "M5 3h10l4 4v14H5zM14 3v5h5M9 12h6M9 16h5",
  message: "M3 5h18v14H3zM3 6l9 7 9-7",
  decision: "M5 6h11l4 4-4 4H5ZM10 3v3m0 8v7m-3 0h6",
  task: "M8 5H4v16h16V5h-4M8 3h8v4H8zM8 13l3 3 5-5",
  state: "M3 4q4-1 9 2 5-3 9-2v15q-4-1-9 2-5-3-9-2ZM12 6v15",
  entry: "M3 4h18v13H10l-5 4v-4H3zM7 9h10M7 13h6",
  view: "M2 4h20v16H2zM2 9h20M6 6.5h.2m3 0h.2",
  bag: "M4 8h16l1 13H3ZM8 10V7a4 4 0 1 1 8 0v3",
};
export function icon(kind) {
  const mark = el("span", "icon");
  mark.setAttribute("aria-hidden", "true");
  const path = Object.hasOwn(strokes, kind) ? strokes[kind] : strokes.paper;
  mark.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg>`;
  return mark;
}

// A two-dimensional cameo in the same palette, part and cut as the person
// on the floor. No second WebGL scene when zipping through the directory.
function cameo(style) {
  const frame = el("span", "cameo");
  const { hair, skin, coat, accent, cut, part, eye } = style;
  frame.setAttribute("aria-hidden", "true");
  const bangs = [
    "M16 41Q9 10 41 11Q69 14 63 43L54 24Q45 32 25 30Z",
    "M15 42Q9 9 39 10Q70 9 64 44Q52 38 49 23Q39 34 21 34Z",
    "M15 39Q10 16 27 16Q28 7 42 12Q53 6 57 16Q71 18 65 41L54 28Q50 34 41 28Q34 34 25 28Z",
    "M14 43Q8 15 30 11Q44 6 61 17Q68 25 65 47L57 32Q50 25 47 25L44 32H26L24 27Z",
    "M15 47Q8 12 38 10Q69 10 64 49Q48 40 45 21Q42 31 24 32Z",
    "M16 42Q10 8 42 11Q39 7 37 5Q57 5 63 25L65 43L57 28Q42 27 36 23L38 28Q26 30 22 28Z",
  ];
  frame.innerHTML = `<svg viewBox="0 0 80 80"><rect width="80" height="80" fill="${accent}"/><circle cx="45" cy="35" r="34" fill="#fff" opacity=".32"/>
    <g transform="translate(40 0) scale(${part} 1) translate(-40 0)">
    <ellipse cx="40" cy="${cut === 4 ? 44 : 36}" rx="25" ry="26" fill="${hair}"/>
    <path d="M7 82 Q10 61 40 60Q71 61 73 82" fill="${coat}"/><path d="M28 62l10 16 2-10 3 10 9-16" fill="#fff8d9"/>
    <rect x="34" y="54" width="12" height="13" rx="5" fill="${skin}"/>
    <rect x="14" y="35" width="52" height="11" rx="6" fill="${skin}"/>
    <ellipse cx="40" cy="38" rx="21" ry="23" fill="${skin}"/>
    <path fill="${hair}" d="${bangs[cut]}"/>
    <path d="M25 42h4m22 0h4" stroke="#bd564d" opacity=".45" stroke-width="4" stroke-linecap="round"/>
    <path d="M30 37v2m20-2v2" stroke="${eye}" stroke-width="5" stroke-linecap="round"/>
    <path d="M35 49q5 5 10 0" stroke="#78373a" stroke-width="2" stroke-linecap="round" fill="none"/>
    </g></svg>`;
  return frame;
}
export function emblem(row, api) {
  if (row.type === "people") return cameo(wardrobe(appearance(row.id, api.getStyle(row.id))));
  return icon(row.key.split(":", 1)[0]);
}

// Match plain text, never render a search hit as HTML, Markdown or a view.
// An excerpt centers the first matched word, even deep in a long manuscript.
export function excerpt(text, query, limit = 680) {
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const found = fold(text);
  const starts = terms.map((t) => found.indexOf(t)).filter((n) => n >= 0);
  const at = starts.length ? Math.min(...starts) : 0;
  const start = Math.max(0, Math.min(text.length - limit, at - 100));
  return (start ? "…" : "") + text.slice(start, start + limit) + (start + limit < text.length ? "…" : "");
}
export function highlight(node, text, query) {
  if (!query) {
    node.textContent = text;
    return;
  }
  const words = fold(query).split(/\s+/).filter(Boolean);
  // Map only the short, displayed excerpt back to original character offsets.
  const normalized = fold(text);
  if (normalized.length !== text.length) {
    node.textContent = text;
    return;
  }
  let cursor = 0;
  while (cursor < text.length) {
    let next = text.length,
      size = 0;
    for (const word of words) {
      const i = normalized.indexOf(word, cursor);
      if (i >= 0 && i < next) {
        next = i;
        size = word.length;
      }
    }
    node.append(text.slice(cursor, next));
    if (size) node.append(el("mark", null, text.slice(next, next + size)));
    cursor = next + size;
  }
}
function links(row, data) {
  if (row.point) return data.landmarks.filter((r) => r.point === row.point && r.key !== row.key);
  if (row.id) return data.records.filter((r) => r.card.agents.includes(row.id));
  return data.people.filter((r) => row.card.agents.includes(r.id));
}
export function plate(row, data, api, query, follow) {
  const article = el("div", "print");
  const caption = el("div", "eyebrow", row.label);
  if (row.shortcut) caption.append(el("kbd", null, row.shortcut.toUpperCase()));
  if (row.id) article.append(emblem(row, api));
  const title = el("h2");
  highlight(title, excerpt(row.title, query, 175), query);
  article.append(caption, title);
  if (row.subtitle && row.subtitle !== row.body) article.append(el("div", "subtitle", row.subtitle));
  if (row.point) article.append(chart(row.point));
  if (row.body) {
    const body = el("p");
    highlight(body, excerpt(row.body, query), query);
    article.append(body);
  }
  connections(article, row, data, api, follow);
  if (row.card)
    article.append(el("code", null, row.card.local ? "Local reading · not a workspace reference" : row.key));
  return article;
}

function connections(article, row, data, api, follow) {
  const related = links(row, data).slice(0, 5);
  if (related.length) {
    article.append(el("div", "related", row.id ? "On the shelves" : row.point ? "Nearby" : "People on this paper"));
    for (const item of related) {
      const b = button("", () => follow(item), "link");
      b.append(emblem(item, api), el("span", null, item.title), el("i", null, "›"));
      article.append(b);
    }
  }
}
