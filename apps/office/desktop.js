import { teamDrafts, matches, addressable } from "./desk-team.js";
import { quickLook } from "./desk-look.js";
import "./desktop.css";
import { trail } from "./desk-trail.js";
import { place, places } from "./places.js";
import { threadFind } from "./desk-find.js";
import { clipping, notebook, selections, prepared, reviewed, fromSources } from "./desk-clippings.js";
// Read the window under the lens, not a long-running agent’s entire record.
const page = 36;
const pi = window.applePi;
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" });
function el(tag, text, cls) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (cls) node.className = cls;
  return node;
}
function button(text, click, title, cls) {
  const b = el("button", text, cls);
  b.type = "button";
  b.onclick = click;
  if (title) b.title = title;
  return b;
}
function reveal(text, ref, cls) {
  return button(text, () => pi.open(ref), `Open ${ref} in Apple Pi`, cls);
}
function fold(label, text, error) {
  const box = el("details", null, error ? "dk-error" : "");
  box.append(el("summary", label), el("pre", text));
  return box;
}
function actor(a, row) {
  const details = row.entry.details;
  if (details?.sender) return details.sender;
  if (row.source === "human") return details?.person_name || "Human";
  if (row.source !== "self") return row.source;
  return row.seq <= (a.inheritedThrough ?? a.parent_seq ?? -1) ? "Inherited" : a.name;
}
function picture(part, ref) {
  const link = button("", null, ref, "dk-picture");
  link.dataset.imageRef = ref;
  const image = el("img");
  image.alt = `Image · ${part.mimeType} · enlarge`;
  image.loading = "lazy";
  image.src = `data:${part.mimeType};base64,${part.data}`;
  link.append(image);
  return link;
}
function block(part, article, ref) {
  if (part.type === "text" && part.text.trim()) article.append(el("div", part.text, "dk-words"));
  if (part.type === "image") article.append(picture(part, ref));
  if (part.type === "attachmentNotice") article.append(el("small", part.text, "dk-attachments"));
  if (part.type !== "toolCall") return false;
  const args = part.arguments;
  const command = ["bash", "pipe", "monitor"].includes(part.name);
  const body = command ? args?.command : JSON.stringify(args, null, 2);
  const details = fold(`${part.name}   ${body?.slice(0, 120) ?? ""}`, body);
  details.classList.toggle("dk-shell", command);
  article.append(details);
  return command;
}
function resultBody(article, body, msg, content) {
  const output = content
    .filter((p) => p.type === "text")
    .map((p) => p.text)
    .join("\n");
  const label = msg.isError ? "Error" : "Result";
  body.append(fold(`${label} · ${msg.toolName}   ${output.slice(0, 110)}`, output, msg.isError));
  article.classList.toggle("dk-command", ["bash", "pipe", "monitor"].includes(msg.toolName));
}
function messageContent(msg) {
  return typeof msg.content === "string" ? [{ type: "text", text: msg.content }] : (msg.content ?? []);
}
function delivery(entry) {
  if (entry.type !== "custom_message") return entry.message;
  const parts = [...messageContent(entry)];
  const count = entry.details?.attachments?.length;
  if (entry.details && !entry.details.sender?.includes("/") && parts[0]?.type === "text")
    parts[0] = { ...parts[0], text: parts[0].text.replace(/^From: [^\n]*\n\n/, "") };
  if (count)
    return {
      content: [
        parts[0],
        ...parts.slice(1).map((p) => (p.type === "image" ? p : { type: "omitted" })),
        { type: "attachmentNotice", text: `${count} attached · open entry to inspect` },
      ],
    };
  return { content: parts };
}
function isChat(row, msg) {
  return row.source === "human" || msg.role === "assistant" || row.entry.details?.sender?.endsWith("/human");
}
// Keep only a reading copy in the bag. The reference, not the transcription,
// goes into a citation; excerpts are only added by an explicit Quote action.
function entryCard(entry, body, markdown) {
  // A visual caption, generated attachment label or truncation notice is not
  // source text. Keep them out of both quote surfaces, including the Bag.
  const prose = body.querySelector(".dk-words");
  const selector = markdown ? (prose ? ".dk-words" : ".dk-shell > pre") : ".dk-words, pre, .dk-error:not(details)";
  const text = Array.from(body.querySelectorAll(selector), (n) => n.textContent).join("\n\n");
  const notes = [entry.subtitle];
  if (body.querySelector(".dk-attachments, .dk-picture")) notes.push("Open entry for attachments");
  if (text.length > 64000) notes.push("Excerpt · first 64,000 characters");
  return {
    ...entry,
    subtitle: notes.join(" · "),
    markdown: markdown && !!prose,
    body: text.slice(0, 64000).replace(/[\uD800-\uDBFF]$/, ""),
  };
}
// Read a carried copy beside the conversation. Keeping it on this desk never
// publishes it, and taking it out of the bag doesn't alter a prepared draft.
function readingPane(node, saved, options, context) {
  const aside = node.querySelector("aside"),
    tray = node.querySelector(".dk-chips");
  const page = el("div", null, "dk-sheet private-surface");
  const quote = button("Quote selection", null, null, "dk-sheet-quote");
  quote.hidden = true;
  aside.prepend(quote, page);
  function open(card) {
    quote.hidden = true;
    const previous = page.querySelector(".dk-copy");
    if (previous) pi.render(previous, null);
    saved.reading = card?.ref;
    node.classList.toggle("dk-reading", !!card);
    if (!card) {
      page.replaceChildren();
      node.querySelector(".dk-info").textContent = "Desk";
      return;
    }
    const back = button("← Desk", () => {
      open();
      render();
      const tab = node.querySelector(".dk-info");
      if (tab.offsetWidth) tab.focus({ preventScroll: true });
      else node.querySelector(".dk-input textarea").focus({ preventScroll: true });
    });
    page.replaceChildren(
      back,
      el("h2", card.title),
      el("small", card.subtitle),
      el("p", card.body),
      el("code", card.ref),
      button("Read in Sources", () => options.source(card)),
      reveal("Apple Pi ↗", card.ref),
    );
    if (card.ref.startsWith("file:")) page.append(button("Files", () => options.showCard(card, "files")));
    context(card, page);
    if (card.markdown && pi.render) {
      const mount = el("div", null, "dk-copy");
      const toggle = button("Source", () => {
        mount.hidden = !mount.hidden;
        toggle.textContent = mount.hidden ? "Formatted" : "Source";
      });
      back.after(toggle);
      page.querySelector("p").before(mount);
      pi.render(mount, { type: "Markdown", props: { text: card.body, external: true } });
    }
    node.querySelector(".dk-info").textContent = "Paper";
    aside.scrollTop = 0;
  }
  function render() {
    tray.replaceChildren();
    if (saved.undo) {
      const undo = button(
        "Undo insert",
        () => {
          const before = saved.undo;
          if (!before) return;
          saved.refs = before.refs;
          const text = node.querySelector(".dk-input textarea");
          text.value = before.text;
          text.dispatchEvent(new Event("input"));
          if (!saved.refs.has(saved.reading)) open();
          render();
          text.focus({ preventScroll: true });
        },
        "Restore the text and references from before this insertion",
        "dk-undo",
      );
      tray.append(undo);
    }
    for (const [ref, card] of saved.refs) {
      const chip = el("div", null, "dk-chip");
      const read = button(
        card.title,
        () => {
          open(card);
          render();
          const tab = node.querySelector(".dk-info");
          if (tab.offsetWidth && !node.classList.contains("dk-expanded")) tab.click();
          page.querySelector("button").focus({ preventScroll: true });
        },
        `Read beside conversation · ${ref}`,
      );
      read.setAttribute("aria-pressed", String(saved.reading === ref));
      const remove = button(
        "×",
        () => {
          saved.undo = null;
          saved.refs.delete(ref);
          node.querySelector(".dk-note").textContent = "";
          if (saved.reading === ref) open();
          render();
          node.querySelector(".dk-input textarea").focus({ preventScroll: true });
        },
        `Detach reference only · ${ref}. Quoted text stays in your message.`,
      );
      remove.setAttribute("aria-label", `Remove ${card.title}`);
      chip.append(read, remove);
      tray.append(chip);
    }
  }
  open(saved.refs.get(saved.reading));
  render();
  return render;
}
function choice(card, options, cite, saved, room) {
  const line = el("div", null, "dk-choice");
  const attach = button(card.title, () => cite([card]), card.ref);
  const detail = el("small", card.ref);
  attach.append(detail);
  attach.disabled = saved.refs.has(card.ref);
  if (room) {
    line.append(attach);
    if (card.note) {
      const preview = el("details");
      preview.append(
        el("summary", "Table note"),
        el("p", card.note),
        button("Insert note & reference", () =>
          cite([card], `${room} · Shared table note\n${clipping([card], [card.note])}`),
        ),
      );
      line.append(preview);
    }
    return line;
  }
  const shared = () => options.getPins().some((c) => c.ref === card.ref);
  const pin = button(
    "Shared pin",
    async () => {
      pin.disabled = true;
      try {
        if (!shared()) await options.put(card, "");
        pin.textContent = "Pinned";
      } catch (e) {
        line.append(el("span", e.message, "dk-error"));
        pin.disabled = false;
      }
    },
    "Share title and reference with everyone at this location",
  );
  if (shared()) {
    pin.disabled = true;
    pin.textContent = "Pinned";
  }
  line.append(attach, pin);
  return line;
}
function clippingRow({ cards, quotes, note }, insert) {
  const preview = el("details"),
    label = cards.map((c) => c.title).join(" ↔ ");
  const excerpt = clipping(cards, quotes);
  const action = cards.length === 2 ? "Insert comparison" : "Insert quote";
  const heading = el("summary", label);
  heading.append(el("small", quotes[0].slice(0, 110)));
  preview.append(heading, el("p", excerpt));
  if (note) preview.append(el("p", `Private note:\n${note}`, "dk-private"));
  preview.append(button(action, () => insert(cards, excerpt)));
  if (note) preview.append(button("Insert with private note", () => insert(cards, clipping(cards, quotes, note))));
  return preview;
}
function fillPicker(picker, options, saved, insert) {
  const tabs = el("div", null, "dk-tabs"),
    rows = el("div");
  picker.replaceChildren(tabs, rows);
  function showBag() {
    const cards = options.getBag().filter((c) => !c.local && c.ref);
    const room = place(options.zone()).name;
    rows.replaceChildren(...cards.map((c) => choice(c, options, insert, saved)));
    if (!cards.length) rows.append(el("p", "Carry an entry, task or paper to attach its reference."));
    else
      rows.append(
        el("small", `Choose a title to attach it privately. Shared pins publish the title and reference in ${room}.`),
      );
  }
  function showTables() {
    rows.replaceChildren();
    for (const room of places) {
      const pins = options.getPins(room.id).filter((c) => !c.local && c.ref);
      if (pins.length)
        rows.append(el("h3", room.name), ...pins.map((c) => choice(c, options, insert, saved, room.name)));
    }
    if (!rows.childElementCount) rows.append(el("p", "No shared references pinned yet."));
  }
  async function showNotes() {
    const wait = el("p", "Reading notebook…");
    rows.replaceChildren(wait);
    const notes = await notebook(options, saved);
    if (!wait.isConnected) return;
    const hint = notes.length
      ? "Open to preview. Inserts include source references."
      : "No matching passages. Annotate or compare papers in the Reading Room. Carry the originals if they leave the shelf.";
    rows.replaceChildren(el("p", hint), ...notes.map((n) => clippingRow(n, insert)));
  }
  function tab(title, run) {
    const item = button(title, () => {
      for (const b of tabs.children) b.setAttribute("aria-pressed", String(b === item));
      run();
      picker.scrollTop = 0;
    });
    tabs.append(item);
    return item;
  }
  const bag = tab("Bag", showBag);
  tab("Tables", showTables);
  tab("Notebook", showNotes);
  bag.click();
}
function papers(node, options, saved, search, a) {
  const path = trail(node, a, saved, options, search, cite);
  const { carry, getBag, bag } = options;
  const label = node.querySelector(".dk-bag"),
    attachments = readingPane(node, saved, options, path.context),
    picker = node.querySelector(".dk-picker"),
    choose = node.querySelector(".dk-choose");
  label.onclick = () => bag();
  function paint(b, held) {
    const selected = held.has(b.dataset.reference);
    b.setAttribute("aria-pressed", String(selected));
    b.textContent = selected ? "In bag" : "Carry";
    b.title = `${selected ? "Remove from bag" : "Carry across campus"} · ${b.dataset.reference}`;
  }
  function closePicker() {
    picker.hidden = true;
    picker.replaceChildren();
    choose.setAttribute("aria-expanded", "false");
  }
  function cite(cards, excerpt, reversible = false) {
    node.querySelector(".dk-note").textContent = "";
    const previous = reversible ? { refs: new Map(saved.refs), text: saved.text } : null;
    saved.undo = null;
    for (const card of cards) if (!saved.refs.has(card.ref)) saved.refs.set(card.ref, card);
    attachments();
    closePicker();
    const text = node.querySelector(".dk-input textarea");
    if (getComputedStyle(text).visibility === "hidden") {
      node.classList.remove("dk-expanded");
      node.querySelector(".dk-info").setAttribute("aria-expanded", "false");
    }
    text.focus({ preventScroll: true });
    if (excerpt) {
      const at = text.value.length;
      const gap = at && !text.value.endsWith("\n\n") ? "\n\n" : "";
      text.setRangeText(`${gap}${excerpt}\n\n`, at, at, "end");
      text.dispatchEvent(new Event("input"));
      text.scrollTop = text.scrollHeight;
    }
    const tray = node.querySelector(".dk-chips");
    if (previous) {
      saved.undo = previous;
      attachments();
      tray.scrollLeft = 0;
    } else tray.scrollLeft = tray.scrollWidth;
  }
  choose.onclick = () => {
    if (!picker.hidden) return closePicker();
    picker.hidden = false;
    choose.setAttribute("aria-expanded", "true");
    fillPicker(picker, options, saved, cite);
  };
  node.onkeydown = (e) => {
    if (e.key !== "Escape" || e.isComposing || e.defaultPrevented) return;
    if (e.target.closest("[data-apple-pi-part]")) {
      e.stopPropagation();
      return;
    }
    if (!picker.hidden) {
      closePicker();
      choose.focus();
    } else if (node.classList.contains("dk-expanded")) {
      const tab = node.querySelector(".dk-info");
      tab.click();
      tab.focus();
    } else if (node.classList.contains("dk-writing")) node.querySelector(".dk-grow").click();
    else if (e.target.matches("textarea")) node.querySelector(".dk-scroll").focus({ preventScroll: true });
    else return;
    e.stopPropagation();
  };
  node.addEventListener("focusin", (e) => {
    if (!picker.hidden && e.target !== choose && !picker.contains(e.target)) closePicker();
  });
  let held;
  function sync() {
    held = new Set(getBag().map((c) => c.ref));
    label.textContent = `Bag · ${held.size}`;
    for (const b of node.querySelectorAll(".dk-take")) paint(b, held);
    closePicker();
  }
  function controls(ref, card) {
    const row = el("div", null, "dk-tools");
    const take = button(
      "",
      () => {
        carry(card());
        sync();
      },
      null,
      "dk-take",
    );
    take.dataset.reference = ref;
    paint(take, held);
    const attach = button("Cite", () => cite([card()]), `Attach ${ref} to your draft`);
    row.append(
      take,
      attach,
      button("Sources", () => options.source(card()), `Read ${ref} in Sources`),
    );
    return row;
  }
  sync();
  const entries = new WeakMap();
  return {
    look: quickLook(options, cite),
    path,
    controls,
    sync,
    entries,
    cite,
    quotes: selections(node, saved, entries, cite),
  };
}
function entryInfo(msg, body, name, { entry, seq }, a) {
  const source = msg.toolName || body.querySelector("summary")?.textContent.split(" ")[0] || name;
  return {
    ref: `entry:${a.id}/${entry.id}`,
    kind: "entry",
    title: `${source} · #${seq}`,
    subtitle: `${a.name} / ${new Date(entry.timestamp).toLocaleString()}`,
    agents: [a.id],
  };
}
function chatTrim(article, body, margin, name, human) {
  article.classList.add("dk-talk");
  article.classList.toggle("dk-human", human);
  const buddy = el("span", null, "dk-buddy");
  buddy.setAttribute("aria-hidden", "true");
  const tail = el("span", null, "dk-tail");
  tail.innerHTML = `<svg viewBox="0 0 15 16" aria-hidden="true"><path d="M15 1 Q9 4 1 2 Q5 11 15 15"/></svg>`;
  body.append(tail);
  margin.prepend(el("b", name));
  article.append(buddy);
}
function fillEntry(row, a, msg, name, article, body, margin) {
  const content = messageContent(msg);
  if (msg.role === "toolResult") {
    resultBody(article, body, msg, content);
    for (const [i, part] of content.entries())
      if (part.type === "image") body.append(picture(part, `entry:${a.id}/${row.entry.id}#image=${i}`));
  } else {
    for (const [i, part] of content.entries())
      if (block(part, body, `entry:${a.id}/${row.entry.id}#image=${i}`)) article.classList.add("dk-command");
    if (msg.errorMessage) body.append(el("div", msg.errorMessage, "dk-error"));

    if (body.querySelector(".dk-words, .dk-picture, .dk-attachments")) {
      body.prepend(el("strong", name, row.source === "self" ? "dk-voice" : "dk-other"));
      if (isChat(row, msg)) chatTrim(article, body, margin, name, msg.role !== "assistant");
    }
  }
}
function entryNode(row, a, papers) {
  const { entry, seq } = row,
    msg = delivery(entry);
  if (!msg) return;
  const article = el("article"),
    body = el("div", null, "dk-body");
  article.dataset.seq = seq;
  const name = actor(a, row);
  const stamp = reveal(`#${seq}   ${time.format(new Date(entry.timestamp))}`, `entry:${a.id}/${entry.id}`, "dk-stamp");
  stamp.title = `${new Date(entry.timestamp).toLocaleString()} · Open entry in Apple Pi`;
  const margin = el("div", null, "dk-margin");
  article.append(margin, body);
  fillEntry(row, a, msg, name, article, body, margin);
  if (!body.children.length) return;
  const info = entryInfo(msg, body, name, row, a);
  const authored = isChat(row, msg) && !entry.details?.sender?.includes("/");
  const card = entryCard(info, body, authored);
  papers.entries.set(article, card);
  const tools = papers.controls(info.ref, () => card);
  margin.append(stamp, tools);
  if (authored && pi.render) formatReply(article, body, tools);
  if (authored && /^[ \t]*`{3,}[ \t]*view\b/m.test(card.body)) {
    const original = reveal("Original view ↗", card.ref, "dk-original-view");
    original.title = `View choices and recorded responses in Apple Pi · ${card.ref}`;
    body.append(original);
  }
  papers.path.decorate(row, card, stamp, tools, article);
  papers.look.decorate(row, body, card, tools, authored);
  return article;
}
// Preserve the actual message beside the host surface. Copying, carrying and
// citing must never depend on a chart's labels, button text or rendered DOM.
function formatReply(article, body, tools) {
  const words = body.querySelectorAll(".dk-words");
  if (!words.length) return;
  if (
    Array.from(words).some((n) => n.textContent.length > 220 || n.textContent.includes("\n")) ||
    body.querySelector("img")
  )
    article.classList.add("dk-letter");
  for (const source of words) {
    const mount = el("div", null, "dk-native");
    source.before(mount);
  }
  const raw = button(
    "Plain",
    () => {
      const open = article.classList.toggle("dk-source");
      raw.textContent = open ? "Rich" : "Plain";
      raw.setAttribute("aria-pressed", String(open));
    },
    "Switch between original Markdown and formatted reply",
    "dk-raw",
  );
  tools.append(raw);
}
// Don't start every diagram and live view in a long transcript on arrival.
// Keep a view's local state as the reader scrolls, until they leave the desk.
function typeset(scroll) {
  const observer = new IntersectionObserver(
    (entries) => {
      for (const { target, isIntersecting } of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        observer.unobserve(target);
        for (const mount of target.querySelectorAll(".dk-native"))
          pi.render(mount, { type: "Markdown", props: { text: mount.nextElementSibling.textContent } });
      }
    },
    { root: scroll, rootMargin: "400px 0px" },
  );
  const watch = (row) => {
    if (row.querySelector(".dk-native")) observer.observe(row);
  };
  const list = scroll.querySelector(".dk-list");
  const changes = new MutationObserver((records) => {
    for (const record of records) {
      record.removedNodes.forEach((row) => observer.unobserve(row));
      record.addedNodes.forEach(watch);
    }
  });
  return {
    start() {
      Array.from(list.children).forEach(watch);
      changes.observe(list, { childList: true });
    },
    stop() {
      changes.disconnect();
      observer.disconnect();
      for (const mount of list.querySelectorAll(".dk-native")) pi.render(mount, null);
    },
  };
}
function resources(s, a) {
  const tasks = s.tasks.filter((t) => t.participants.some((p) => p.id === a.id));
  const ids = new Set(tasks.flatMap((t) => t.participants.map((p) => p.id)));
  return {
    questions: (s.elicitations ?? [])
      .filter((q) => q.requesterId === a.id && q.status === "pending" && !q.dismissed)
      .map((q) => ({
        title: q.spec.title,
        subtitle: a.name,
        body: q.spec.description || "",
        kind: "decision",
        ref: `decision:${q.id}${q.revision ? `@${q.revision}` : ""}`,
        agents: [a.id],
      })),
    apps: s.views.filter((v) => v.trajectory === a.id).map(appCard),
    library: s.views.filter((v) => v.trajectory !== a.id).map(appCard),
    projects: tasks.map((t) => ({
      title: t.title,
      subtitle: `#${t.id} · ${t.status}`,
      body: [t.blocked_reason, t.participants.map((p) => p.name).join(" · ")].filter(Boolean).join("\n"),
      ref: `task:${t.id}`,
      kind: "task",
      agents: t.participants.map((p) => p.id),
    })),
    team: s.trajectories
      .filter((p) => p.id !== a.id && (ids.has(p.id) || p.name === a.started_by || p.started_by === a.name))
      .map((p) => [p.name, p.id]),
    commands: s.commands.filter((c) => c.trajectory === a.name).map((c) => `${c.state} · ${c.command}`),
    model: a.model || s.model,
    purpose: a.purpose,
    cwd: a.cwd,
  };
}
function appCard(v) {
  return {
    title: v.title || v.path.split("/").pop(),
    subtitle: v.agent,
    body: v.path,
    ref: `file:${v.path}@${v.revision}`,
    kind: "app",
    agents: v.trajectory === "workspace" ? [] : [v.trajectory],
  };
}
function shelf(r, visit, papers) {
  const items = [];
  function group(title, rows, render) {
    if (rows.length) items.push(el("h3", title), ...rows.map(render));
  }
  if (r.purpose) items.push(el("p", r.purpose));
  const link = (card) => {
    const row = el("div", null, "dk-link");
    const open = card.kind === "app" ? `view:${card.body}` : card.ref;
    const title = card.kind === "task" ? `${card.title} · ${card.subtitle}` : card.title;
    row.append(
      reveal(`${title} ↗`, open),
      papers.controls(card.ref, () => card),
    );
    return row;
  };
  group("Questions", r.questions, link);
  group("Commands now", r.commands, (c) => fold(c.slice(0, 80), c));
  group("Apps", r.apps, link);
  if (r.library.length) {
    const all = el("details", null, "dk-launcher");
    all.append(el("summary", `More apps · ${r.library.length}`));
    all.ontoggle = () => {
      if (all.open && !all.querySelector(".dk-link")) all.append(...r.library.map(link));
    };
    items.push(all);
  }
  group("Tasks", r.projects, link);
  group("Related desks", r.team, ([name, id]) => button(name, () => visit(id), `Visit ${name}`));
  items.push(el("h3", "Environment"), el("code", r.model), el("code", r.cwd));
  return items;
}
function status(a) {
  if (!a) return "Unavailable";
  if (a.held) return "Held";
  if (a.select_wait) return "Waiting";
  if (a.interrupted) return "Interrupted";
  return a.state === "running" ? "Running" : "Idle";
}
function compose(node, a, saved) {
  const text = node.querySelector(".dk-input textarea"),
    draft = node.querySelector(".dk-draft"),
    note = node.querySelector(".dk-note");
  const grow = node.querySelector(".dk-grow");
  function size() {
    const large = node.classList.contains("dk-writing");
    grow.setAttribute("aria-expanded", String(large));
    grow.title = large ? "Return to conversation · Escape" : "Expand draft";
    grow.setAttribute("aria-label", grow.title);
    node.querySelector(".dk-writing-title").textContent =
      `Private draft to ${a.name} · ${text.value.length.toLocaleString()} characters`;
  }
  grow.onclick = () => {
    node.classList.toggle("dk-writing");
    size();
    text.focus({ preventScroll: true });
  };
  let busy = false;
  const sync = () => {
    size();
    draft.disabled = busy || !text.value.trim();
    text.rows = Math.max(2, Math.min(6, text.value.split("\n", 6).length));
    note.textContent = "";
  };
  text.placeholder = `Write to ${a.name}…`;
  text.setAttribute("aria-label", text.placeholder);
  text.value = saved.text;
  text.oninput = () => {
    saved.undo = null;
    node.querySelector(".dk-undo")?.remove();
    saved.text = text.value;
    sync();
  };
  text.onkeydown = (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) draft.click();
    }
  };
  sync();
  draft.onclick = async () => {
    const visit = saved.visit,
      message = text.value,
      refs = Array.from(saved.refs.keys());
    busy = draft.disabled = true;
    try {
      const s = await pi.state();
      if (
        visit !== saved.visit ||
        node.closest("[hidden], [inert]") ||
        document.querySelector("dialog[open]") ||
        text.value !== message ||
        JSON.stringify(refs) !== JSON.stringify(Array.from(saved.refs.keys()))
      )
        return;
      if (!matches(s.trajectories.filter(addressable), a)) throw new Error("Recipient changed. Reopen this desk.");
      pi.draft(message, { to: [a.name], refs });
      saved.undo = null;
      node.querySelector(".dk-undo")?.remove();
      note.textContent = `Check Apple Pi’s composer before sending to ${a.name}. “Append” keeps existing recipients.`;
    } catch (e) {
      note.textContent = e.message;
    } finally {
      busy = false;
      draft.disabled = !text.value.trim();
    }
  };
}
// A reply may be separated from its prompt by hundreds of shell calls. Look
// up just the matching sequence numbers, then read those entries normally.
function turns(back) {
  return `SELECT seq FROM transcript
    WHERE trajectory_id=? AND seq${back ? "<" : ">"}?
    AND (source='human' OR (source='peer' AND entry->>'$.details.sender' LIKE '%/human')
      OR (role='assistant' AND EXISTS (SELECT 1 FROM json_each(entry,'$.message.content') b
        WHERE b.type='text' OR (b.type='object' AND b.value->>'type' IN ('text','image')))))
    ORDER BY seq ${back ? "DESC" : "ASC"} LIMIT ?`;
}
async function conversation(name, at, back, count) {
  const matches = await pi.sql(turns(back), [name, at, count]);
  if (back) matches.reverse();
  const result = await Promise.all(matches.map(({ seq }) => pi.api.entries({ name, count: 1, after: seq - 1 })));
  return result.flat();
}
function history(node, a, papers, saved, search) {
  const scroller = node.querySelector(".dk-scroll"),
    list = node.querySelector(".dk-list"),
    empty = node.querySelector(".dk-empty");
  const earlier = node.querySelector(".dk-earlier"),
    later = node.querySelector(".dk-later"),
    latest = node.querySelector(".dk-last");
  let first,
    last,
    chatStart,
    chatEnd = false,
    through,
    hasPrevious = false,
    busy = false,
    browsing = false,
    version = 0,
    wanted = 0;
  const modes = node.querySelectorAll("[data-filter]");
  function newEntries(added) {
    if (last === undefined) return;
    for (const tab of modes) {
      const selector = { chat: ".dk-talk", commands: ".dk-command" }[tab.dataset.filter] || "article";
      if (added.some((n) => n.matches(selector))) {
        tab.dataset.new = "true";
        tab.setAttribute("aria-label", `${tab.textContent}, new entries`);
      }
    }
  }
  // A desk can accrue thousands of tool calls while nobody is sitting here.
  // Don't replay the gap. Keep the old page until the reader asks to jump.
  const far = () => browsing || wanted - last > page * 2;
  function attention() {
    const tab = node.querySelector('nav [aria-pressed="true"]');
    if (!scroller.clientHeight) return;
    if (far()) {
      latest.hidden = false;
      latest.title = "Jump to latest";
      latest.textContent = "↓ Latest";
      return;
    }
    latest.hidden = bottom();
    if (latest.hidden) {
      pinnedTop = scroller.scrollTop;
      pinnedRange = scroller.scrollHeight - scroller.clientHeight;
      delete tab.dataset.new;
      tab.removeAttribute("aria-label");
    }
    latest.title = tab.dataset.new ? "Jump to new entries" : "Jump to latest";
    latest.textContent = tab.dataset.new ? "↓ New" : "↓ Latest";
  }
  const bottom = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop < 24;
  function check() {
    const inChat = node.dataset.mode === "chat";
    later.hidden = !browsing || (inChat && through === wanted);
    later.textContent = inChat ? "↓ Later conversation" : "↓ Later entries";
    earlier.hidden = node.dataset.mode === "chat" ? chatEnd || !hasPrevious : !hasPrevious;
    const selector = { chat: ".dk-talk", commands: ".dk-command" }[node.dataset.mode] ?? "article";
    empty.hidden = Boolean(list.querySelector(selector));
    empty.textContent =
      {
        commands: "No shell calls in these entries.",
        chat: "No conversation in these entries. Check the transcript or load earlier entries.",
      }[node.dataset.mode] ?? "No messages in these entries.";
    attention();
  }
  let pinnedTop = 0,
    pinnedRange = 0;
  // Earlier rows arrive as plain text; the host can typeset them (or load
  // an image) several layouts later. Keep the same row under the reader's
  // eye only while the scrollbar remains where we put it.
  let anchor;
  function bookmark() {
    const top = scroller.getBoundingClientRect().top;
    const row = Array.from(list.children).find((n) => n.offsetHeight && n.getBoundingClientRect().bottom > top);
    const y = row && row.getBoundingClientRect().top - top;
    const height = scroller.scrollHeight;
    return () => {
      scroller.scrollTop += scroller.scrollHeight - height;
      anchor = row && { row, y, at: scroller.scrollTop };
      preserve();
    };
  }
  function preserve() {
    if (!anchor) return;
    if (scroller.scrollTop !== anchor.at || !anchor.row.offsetHeight || latest.hidden) {
      anchor = undefined;
      return;
    }
    scroller.scrollTop += anchor.row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - anchor.y;
    anchor.at = scroller.scrollTop;
  }
  function jump() {
    anchor = undefined;
    scroller.scrollTop = scroller.scrollHeight;
    check();
  }
  latest.onclick = () => {
    search.close();
    papers.path.leave();
    if (busy) cancel();
    if (far()) void read(false, true);
    else jump();
  };
  // A scroll event from our jump can arrive after a chart changed the
  // document height but before ResizeObserver. A temporary shrink in WebKit
  // can even clamp scrollTop before the native view finishes mounting.
  scroller.onscroll = () => {
    const range = scroller.scrollHeight - scroller.clientHeight;
    if (latest.hidden && (scroller.scrollTop >= pinnedTop || range !== pinnedRange) && !bottom()) return;
    attention();
  };
  function switchTab(tab) {
    if (node.classList.contains("dk-writing")) node.querySelector(".dk-grow").click();
    anchor = undefined;
    node.classList.remove("dk-expanded");
    node.querySelector(".dk-info").setAttribute("aria-expanded", "false");
    saved.offsets[node.dataset.mode] = bottom() ? null : scroller.scrollTop;
    saved.mode = node.dataset.mode = tab.dataset.filter;
    for (const b of modes) b.setAttribute("aria-pressed", String(b === tab));
    check();
    scroller.scrollTop = saved.offsets[saved.mode] ?? scroller.scrollHeight;
    attention();
  }
  for (const tab of modes)
    tab.onclick = () => {
      if (papers.path.switchTo(tab.dataset.filter)) return;
      search.close();
      papers.path.clear();
      switchTab(tab);
    };
  function tail(rows) {
    return rows.at(-1)?.seq ?? last ?? -1;
  }
  function prependWindow(rows, added) {
    first = rows[0]?.seq ?? first;
    hasPrevious = rows.length === page && first > 0;
    for (const row of list.querySelectorAll("[data-early]")) if (Number(row.dataset.early) >= first) row.remove();
    const next = list.querySelector(":scope > article:not([data-early])");
    if (next) next.before(...added);
    else list.append(...added);
  }
  function appendWindow(rows, added) {
    for (const row of list.querySelectorAll("[data-late]")) if (Number(row.dataset.late) <= tail(rows)) row.remove();
    const next = list.querySelector(":scope > article[data-late]");
    if (next) next.before(...added);
    else list.append(...added);
  }
  function followTail() {
    return last === undefined || (!browsing && bottom() && !saved.resume);
  }
  function insert(rows, back) {
    const follow = followTail();
    if (!back) saved.resume = false;
    const restore = back && bookmark();
    const added = rows.map((row) => entryNode(row, a, papers)).filter(Boolean);
    if (!back) newEntries(added);
    if (back || first === undefined) {
      prependWindow(rows, added);
    } else appendWindow(rows, added);
    if (!back) {
      last = tail(rows);
      browsing = browsing && last < wanted;
    }
    check();
    if (back) restore();
    else if (follow) jump();
  }
  function edge(back) {
    if (back) return Math.min(first, chatStart ?? first);
    return Number(list.querySelector(":scope > article[data-late]:last-child")?.dataset.late ?? last);
  }
  function extras(rows, back) {
    return rows
      .map((r) => {
        const n = entryNode(r, a, papers);
        if (n) n.dataset[back ? "early" : "late"] = r.seq;
        return n;
      })
      .filter(Boolean);
  }
  async function extendChat(auto, request, back = true, count = 6) {
    const at = edge(back),
      cut = wanted;
    const rows = await conversation(a.id, at, back, count);
    if (!node.isConnected || request !== version || edge(back) !== at) return;
    const additions = extras(rows, back);
    if (!back) {
      through = rows.length < count ? cut : undefined;
      list.append(...additions);
      check();
      return;
    }
    prependChat(rows, additions, count, auto);
  }
  function prependChat(rows, additions, count, auto) {
    const restore = bookmark();
    const follow = auto && bottom() && node.dataset.mode === "chat";
    chatEnd = rows.length < count;
    chatStart = rows[0]?.seq;
    list.prepend(...additions);
    check();
    if (follow) jump();
    else restore();
  }
  // A centered transcript page can consist almost entirely of tools. Fill
  // the neighbouring turns without pretending the intervening trace loaded.
  // An optional context failure must not obscure an already located entry.
  function surround(target) {
    const shown = Array.from(list.querySelectorAll(":scope > .dk-talk"));
    if (hasPrevious && !chatEnd && shown[0] === target) void extendChat(false, version, true, 2).catch(() => {});
    if (browsing && through !== wanted && shown.at(-1) === target)
      void extendChat(false, version, false, 2).catch(() => {});
  }
  function reset() {
    anchor = undefined;
    list.replaceChildren();
    first = last = chatStart = through = undefined;
    chatEnd = browsing = false;
    saved.offsets = {};
  }
  function windowAt(back, fresh) {
    return fresh ? {} : back ? { before: first } : { after: last };
  }
  const conversationPage = (back, fresh) => !fresh && (back || browsing) && node.dataset.mode === "chat";
  async function load(back, fresh, request) {
    if (conversationPage(back, fresh)) {
      await extendChat(false, request, back);
      return true;
    }
    const at = windowAt(back, fresh);
    const rows = await pi.api.entries({ name: a.id, count: page, ...at });
    if (!node.isConnected || request !== version) return false;
    if (fresh) reset();
    const initial = last === undefined;
    insert(rows, back);
    if (initial && hasPrevious && list.querySelectorAll(".dk-talk").length < 3) await extendChat(true, request);
    return back || rows.length > 0;
  }
  function retry(error, back, fresh) {
    const fault = node.querySelector(".dk-fault");
    fault.hidden = false;
    fault.textContent = `Retry read · ${error.message}`;
    fault.onclick = () => read(back || (last >= wanted && node.dataset.mode === "chat" && hasPrevious), fresh && far());
  }
  const needsMore = (advanced) => advanced && last < wanted && !far();
  async function read(back = false, fresh = false) {
    if (busy || !node.isConnected) return;
    const request = version;
    busy = earlier.disabled = later.disabled = true;
    let more = false;
    try {
      const advanced = await load(back, fresh, request);
      if (request !== version) return;
      more = needsMore(advanced);
      node.querySelector(".dk-fault").hidden = true;
    } catch (e) {
      if (request === version) retry(e, back, fresh);
    } finally {
      if (request === version) busy = earlier.disabled = later.disabled = false;
    }
    if (more) void read();
  }
  earlier.onclick = () => read(true);
  later.onclick = () => read();
  function cancel() {
    anchor = undefined;
    version++;
    busy = earlier.disabled = later.disabled = false;
  }
  // Reuse the window (including any live view state) whenever possible. A
  // distant jump reads one centered page and stays there until the human
  // requests a later page or explicitly returns to the live tail.
  async function locate(hit, active) {
    if (!Number.isSafeInteger(hit.seq) || hit.seq < 0) return;
    const from = papers.path.place();
    let target = list.querySelector(`:scope > article[data-seq="${hit.seq}"]:not([data-early],[data-late])`);
    if (!target) {
      const rows = await pi.api.entries({ name: a.id, at: hit.seq, count: page });
      if (!active() || !rows.some((row) => row.seq === hit.seq)) return;
      const articles = rows.map((row) => entryNode(row, a, papers));
      target = articles[rows.findIndex((row) => row.seq === hit.seq)];
      if (!target) throw Error(`No displayable message at #${hit.seq}.`);
      cancel();
      reset();
      prependWindow(rows, articles.filter(Boolean));
      hasPrevious = first > 0;
      last = tail(rows);
      browsing = last < wanted;
      node.querySelector(".dk-fault").hidden = true;
    }
    if (busy) cancel();
    const mode = hitMode(target, hit, hit.mode ?? node.dataset.mode);
    switchTab(node.querySelector(`[data-filter="${mode}"]`));
    papers.path.moved(from, hit);
    if (mode === "chat") surround(target);
    return target;
  }
  function refresh(seq) {
    wanted = seq ?? -1;
    if (far()) {
      if (browsing && through !== wanted) later.hidden = false;
      attention();
    } else if (last === undefined || last < wanted) void read();
    else saved.resume = false;
  }
  return { refresh, locate, cancel, preserve };
}
function hitMode(target, hit, current) {
  if (current === "all") return "all";
  if (current === "commands" && hit.mode && target.matches(".dk-command")) return "commands";
  if (hit.kind === "Commands" || hit.kind === "Output") return target.matches(".dk-command") ? "commands" : "all";
  return target.matches(".dk-talk") ? "chat" : "all";
}
function station(a, options, saved) {
  const { visit, find } = options;
  const desk = el("section", null, "dk");
  desk.dataset.mode = saved.mode;
  desk.innerHTML = `<nav>
      <button class="dk-find" title="Switch agent…"><span class="dk-light"></span><b></b><span class="dk-status"></span></button>
      <div class="dk-segments"><button data-filter="chat">Chat</button><button data-filter="all">Transcript</button><button data-filter="commands">Shell</button></div>
      <button class="dk-search" title="Find in thread (⌘ / Ctrl + F)" aria-label="Find in thread" aria-expanded="false"><svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" stroke-width="2" fill="none"><circle cx="6.25" cy="6.25" r="4.5"/><path d="M9.5 9.5 14 14" stroke-linecap="round"/></svg></button>
      <button class="dk-bag" title="Open bag"></button><button class="dk-info" aria-expanded="false" title="Show desk information"></button></nav>
      <main><button class="dk-fault" hidden></button>
      <div class="dk-scroll" tabindex="0" aria-label="Agent record"><div class="dk-page"><button class="dk-earlier" hidden>↑ Earlier entries</button><div class="dk-list"></div><p class="dk-empty">Reading…</p><button class="dk-later" hidden>↓ Later entries</button></div></div>
      <footer><div class="dk-writing-title private-surface"></div><button class="dk-quote" hidden>Quote selection</button><button class="dk-last" hidden>↓ Latest</button><div class="dk-note" role="status"></div><div class="dk-chips"></div><div class="dk-input">
      <button class="dk-choose" aria-expanded="false" title="Attach from bag, table or notebook" aria-label="Attach from bag, table or notebook"><svg width="18" height="19" viewBox="0 0 18 19" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M6 11 13 4a1.6 1.6 0 0 1 2.3 2.3l-8.2 8.2a3 3 0 1 1-4.3-4.3L11 2a4.5 4.5 0 0 1 6.4 6.4L9 17" transform="translate(-1 0)"/></svg></button>
      <button class="dk-team-open" title="Team Drafts · Address a separate message to one or more agents" aria-label="Team Drafts" aria-haspopup="dialog"><svg width="19" height="16" aria-hidden="true" viewBox="0 0 21 16" fill="currentColor"><circle cx="14" cy="5" r="3"/><path d="M13 9q7-1 7 5h-6z"/><circle cx="7" cy="4.5" r="3.6"/><path d="M.5 15q0-6 6.5-6t6.5 6z"/></svg><span>Team…</span></button>
      <div class="dk-picker" hidden></div><textarea rows="2"></textarea><button class="dk-grow"><svg width="13" height="13" viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M2 7v5h5M7 2h5v5M2 12 12 2"/></svg></button><button class="dk-draft" title="Offer draft to Apple Pi for review · ⌘ / Ctrl + Enter · Never sends">Draft…</button></div></footer></main>
      <aside><div class="dk-resources"></div></aside>`;
  const get = (q) => desk.querySelector(q);
  get(".dk-find").onclick = () => find();
  get(".dk-find b").textContent = a.name;
  get(".dk > aside").prepend(reveal("Open in Apple Pi ↗", `agent:${a.id}`, "dk-open"));
  get(".dk-info").onclick = (e) =>
    e.currentTarget.setAttribute("aria-expanded", String(desk.classList.toggle("dk-expanded")));
  // Keep a live conversation pinned as the window shrinks, but never pull a
  // reader away from older entries.
  const scroll = get(".dk-scroll");
  const replies = typeset(scroll);
  const resize = new ResizeObserver(() => {
    if (!scroll.clientHeight) return;
    read?.preserve();
    if (get(".dk-last").hidden) scroll.scrollTop = scroll.scrollHeight;
  });
  const search = threadFind(desk, a.id, (hit, active) => {
    if (!read) throw Error("Wait for the record to load.");
    return read.locate(hit, active);
  });
  const rack = papers(desk, options, saved, search, a);
  const team = teamDrafts(desk, saved, a.name);
  let pending = saved.place;
  for (const tab of desk.querySelectorAll("[data-filter]"))
    tab.setAttribute("aria-pressed", String(tab.dataset.filter === saved.mode));
  let read;
  let signature;
  const current = {
    name: a.name,
    id: a.id,
    desk,
    jump(seq) {
      if (desk.classList.contains("dk-writing")) get(".dk-grow").click();
      if (!read) pending = { seq };
      else void rack.path.jump({ seq });
    },
    quote(...args) {
      fromSources(rack.cite, ...args);
    },
    insert({ cards, text }) {
      rack.cite(cards, text, true);
    },
    brief: (value) => team.brief(value),
    status: get(".dk-status"),
    save() {
      resize.disconnect();
      saved.visit++;
      saved.resume = true;
      if (scroll.clientHeight) saved.top = scroll.scrollTop;
      saved.side = get(".dk > aside").scrollTop;
      saved.expanded = desk.classList.contains("dk-expanded");
      if (scroll.clientHeight) saved.place = get(".dk-last").hidden ? null : rack.path.place();
      pending = null;
      team.close();
      rack.look.close();
      rack.path.close();
      search.stop();
      read?.cancel();
      rack.quotes.stop();
      replies.stop();
    },
    restore() {
      rack.sync();
      desk.classList.toggle("dk-expanded", saved.expanded);
      get(".dk-info").setAttribute("aria-expanded", String(saved.expanded));
      scroll.scrollTop = saved.top;
      get(".dk > aside").scrollTop = saved.side;
      const copy = get(".dk-copy:empty");
      if (copy)
        pi.render(copy, { type: "Markdown", props: { text: copy.nextElementSibling.textContent, external: true } });
      search.start();
      rack.quotes.start();
      replies.start();
      resize.observe(scroll);
      resize.observe(get(".dk-list"));
    },
    update(s) {
      const live = s.trajectories.find((t) => t.id === a.id);
      current.status.textContent = status(live);
      if (!live) {
        get(".dk-empty").textContent = "Desk unavailable. Open Apple Pi for the saved record.";
        return;
      }
      get(".dk-find b").textContent = live.name;
      get(".dk-find").title = `${live.name} · ${status(live)} — Switch agent…`;
      get(".dk-light").dataset.status = status(live);
      read ??= history(desk, live, rack, saved, search);
      read.refresh(live.last_seq);
      if (pending) {
        void rack.path.jump(pending);
        pending = null;
      }
      const data = resources(s, live),
        key = JSON.stringify(data);
      if (key === signature) return;
      signature = key;
      const launcher = get(".dk-launcher")?.open;
      get(".dk-resources").replaceChildren(...shelf(data, visit, rack));
      if (launcher && get(".dk-launcher")) get(".dk-launcher").open = true;
    },
  };
  compose(desk, a, saved);
  return current;
}
// A few warm desks retain their exact reading surface, including expanded
// command output. Drafts and citations outlive eviction; none is shared.
export function desktop(root, options) {
  const memory = new Map(),
    warm = new Map();
  let active,
    reading = false,
    again = false;
  async function refresh() {
    if (!active) return;
    if (reading) {
      again = true;
      return;
    }
    reading = true;
    const current = active;
    try {
      const state = await pi.state();
      if (active === current) current.update(state);
    } catch (e) {
      current.status.textContent = "Offline";
      current.desk.querySelector(".dk-find").title = `Read failed · ${e.message}`;
      current.desk.querySelector(".dk-empty").textContent = `Read failed · ${e.message}`;
    } finally {
      reading = false;
      if (again) {
        again = false;
        void refresh();
      }
    }
  }
  pi?.onChange(refresh);
  function show(a, space) {
    active?.save();
    active = null;
    root.replaceChildren();
    if (!a) return;
    const key = JSON.stringify([space, a.id]);
    if (!memory.has(key))
      memory.set(key, {
        scope: "Messages",
        stars: new Map(),
        back: [],
        forward: [],
        visit: 0,
        mode: "chat",
        text: "",
        refs: new Map(),
        offsets: {},
        top: 0,
        side: 0,
        expanded: false,
      });
    const previous = warm.get(key);
    active = previous?.name === a.name ? previous : station({ id: a.id, name: a.name }, options, memory.get(key));
    warm.delete(key);
    warm.set(key, active);
    if (warm.size > 6) warm.delete(warm.keys().next().value);
    root.append(active.desk);
    active.restore();
    void refresh();
  }
  function transfer(id, check, value) {
    if (!active || active.id !== id || !active.desk.isConnected) return false;
    let draft;
    try {
      draft = check(value);
    } catch {
      return false;
    }
    if (!draft) return false;
    active.insert(draft);
    return true;
  }
  show.brief = async (id, value) => (active?.id === id && active?.desk.isConnected ? active.brief(value) : false);
  show.prepare = (id, value) => transfer(id, prepared, value);
  show.review = (id, value) => transfer(id, reviewed, value);
  show.jump = (id, seq) => {
    if (!active || active.id !== id || !Number.isSafeInteger(seq) || seq < 0)
      throw Error("Open the original Chat to jump to this entry.");
    active.jump(seq);
  };
  show.quote = (id, ...args) => {
    if (!active || active.id !== id || !active.desk.isConnected || active.desk.closest("[hidden],[inert]"))
      throw Error("Open Chat at the original desk before inserting this source.");
    active.quote(...args);
  };
  return show;
}
