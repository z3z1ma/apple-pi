import { inks } from "./board-art.js";

export function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = `pb-${cls}`;
  if (text != null) n.textContent = text;
  return n;
}
export function button(text, action, cls) {
  const b = el("button", cls, text);
  b.type = "button";
  b.onclick = action;
  return b;
}
export function source(ref, caption = ref) {
  const link = button(`${caption} ↗`, () => window.applePi.open(ref), "source");
  link.title = `Open in Apple Pi · ${ref}`;
  return link;
}
export function stamp(task) {
  const node = el("span", "stamp", task.status);
  node.style.setProperty("--ink", inks[task.status]);
  return node;
}
const format = new Intl.DateTimeFormat(undefined, {
  year: "numeric",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
});
export function when(at) {
  if (!at || !Number.isFinite(Date.parse(at))) return "Time unavailable";
  return format.format(new Date(at));
}
export function taskPaper(t) {
  return {
    ref: `task:${t.id}`,
    kind: "task",
    title: t.title,
    subtitle: `#${t.id} · ${t.status}`,
    agents: t.participants.map((p) => p.id),
    body: [
      t.blocked_reason,
      t.outcome && `Outcome: ${t.outcome}`,
      t.participants.map((p) => p.name).join(" · "),
      t.creator && `Created by ${t.creator}`,
    ]
      .filter(Boolean)
      .join("\n"),
  };
}
export function carry(card, api, label) {
  const take = button(
    "",
    () => {
      api.carry(card);
      update();
    },
    "take",
  );
  function update() {
    const held = api.getBag().some((c) => c.ref === card.ref);
    take.textContent = held ? "In bag" : label;
    take.setAttribute("aria-pressed", String(held));
    take.title = held ? "Remove from bag" : "Take a copy across campus";
  }
  take.refresh = update;
  update();
  return take;
}
export async function brief(n, t, api) {
  if (!t.description_revision) {
    n.textContent = "No brief on file.";
    return;
  }
  try {
    const path = `${t.dir}/task.md`;
    const file = await window.applePi.api.file({ path });
    if (!file.ok) throw new Error("Unavailable");
    const text = await file.text(),
      revision = file.headers.get("X-Revision");
    n.textContent = text || "Empty brief.";
    if (!revision || !text) return;
    const card = {
      ...taskPaper(t),
      kind: "brief",
      ref: `file:${path}@${revision}`,
      title: `Brief · ${t.title}`,
      subtitle: `Task #${t.id} · ${revision.slice(0, 15)}`,
      body: text.length > 8000 ? text.slice(0, 8000) + "\n… Open source for full brief." : text,
    };
    const tools = el("div", "tools");
    tools.append(carry(card, api, "Carry brief"), source(card.ref, revision.slice(0, 15)));
    n.prepend(tools);
  } catch {
    n.textContent = "Could not read task.md. ";
    n.append(button("Retry", () => brief(n, t, api)));
  }
}
