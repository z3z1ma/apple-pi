import "./desk-look.css";
import { fileRef, titleOf, digest } from "./files-project.js";
import { button, el } from "./panes.js";
import { captureQuote } from "./marginalia.js";
import { clipping } from "./desk-clippings.js";

const pi = window.applePi;

// A written pin isn't proof that a file is available, or permission to
// fetch it. Pass the exact revision and line to Files only on a click.
function pins(words) {
  const files = new Map();
  const address =
    /(?<![\w/])file:\/[^@#\s`"'<>()[\]]+@sha256:[a-f0-9]{64}(?:#L[1-9]\d*-L[1-9]\d*)?(?=$|[\s`"'<>()[\],;!?]|\.(?=\s|$))/g;
  for (const word of words) {
    for (const [raw] of word.textContent.matchAll(address)) {
      const [ref, lines] = raw.split("#");
      const match = fileRef.exec(ref);
      if (!match) continue;
      const [line, last] = lines ? lines.slice(1).split("-L").map(Number) : [];
      if (lines && (!Number.isSafeInteger(last) || last < line)) continue;
      files.set(raw, {
        ref,
        line,
        raw,
        title: titleOf(match[1]),
        label: [digest(match[2]), lines].filter(Boolean).join(" · "),
      });
      if (files.size === 24) return [...files.values()];
    }
  }
  return [...files.values()];
}
function rack(files, options, leave) {
  const rack = el("div", "dk-files");
  const heading = el("div", "dk-caption", "File references");
  rack.append(heading);
  if (files.length > 1 && options.reviewFiles) {
    const all = button(`Review ${files.length} in Files`, () => {
      leave();
      options.reviewFiles(files.map(({ ref, line }) => ({ ref, line })));
    });
    heading.append(all);
  }
  for (const file of files) {
    const b = button(
      "",
      () => {
        leave();
        options.showCard({ ref: file.ref, line: file.line, title: file.title, kind: "artifacts" }, "files");
      },
      "dk-file",
    );
    b.title = `Look up in Files · ${file.raw}`;
    b.append(el("span", "", file.title), el("small", "", file.label));
    rack.append(b);
  }
  return rack;
}
// The reader can stay warm in several Spaces. Keep only display metadata,
// not another reference to an entire message with its tool and image payloads.
function facts({ entry, seq, source, stack_version_id }) {
  const { sender, person_name, messageId, task, attachments } = entry.details ?? {};
  const { role, toolName, model, provider, stopReason, usage } = entry.message ?? {};
  return {
    seq,
    source,
    stack: stack_version_id,
    timestamp: entry.timestamp,
    sender,
    person_name,
    messageId,
    task,
    attachments,
    role,
    toolName,
    model,
    provider,
    stopReason,
    usage,
  };
}
function metadata(info, card) {
  const meta = el("dl", "dk-facts");
  function add(label, value) {
    if (value !== undefined && value !== null && value !== "")
      meta.append(el("dt", "", label), el("dd", "", String(value)));
  }
  add("Entry", card.ref);
  add("Sequence", info.seq);
  add("Stack version", info.stack);
  add("Recorded", new Date(info.timestamp).toISOString());
  add("Source", info.source);
  add("Sender", info.sender);
  add("Person", info.person_name);
  add("Message", info.messageId);
  add("Task", info.task);
  add("Role", info.role);
  add("Tool", info.toolName);
  add("Model", info.model);
  add("Provider", info.provider);
  add("Stop", info.stopReason);
  const u = info.usage;
  if (u) {
    add("Input tokens", u.input);
    add("Output tokens", u.output);
    add("Cache read", u.cacheRead);
    add("Cache write", u.cacheWrite);
    add("Cost · USD", u.cost?.total);
  }
  return meta;
}
function picture(src, label) {
  const item = el("div", "dk-plate"),
    image = el("img", "");
  const place = el("div", "dk-slide");
  const size = el("span", "", label);
  const zoom = button("Actual size", () => {
    const actual = place.classList.toggle("dk-full");
    zoom.textContent = actual ? "Fit" : "Actual size";
    zoom.setAttribute("aria-pressed", String(actual));
  });
  zoom.disabled = true;
  image.alt = label;
  image.onload = () => {
    zoom.disabled = false;
    size.textContent = `${label} · ${image.naturalWidth} × ${image.naturalHeight}`;
  };
  image.onerror = () => (size.textContent = "Image unavailable");
  image.src = src;
  const line = el("div", "dk-caption");
  line.append(size, zoom);
  place.append(image);
  item.append(line, place);
  return item;
}
const imageTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const previewLimit = 65536;
async function load(file, signal) {
  const response = await pi.api.attachment({ id: file.id }, { signal });
  if (!response.ok) {
    await response.body?.cancel();
    throw Error("Attachment unavailable");
  }
  const blob = await response.blob();
  if (blob.size !== file.size) throw Error("Size changed");
  if (imageTypes.has(file.mimeType)) {
    signal.throwIfAborted();
    const url = URL.createObjectURL(blob.slice(0, blob.size, file.mimeType));
    signal.addEventListener("abort", () => URL.revokeObjectURL(url), { once: true });
    return picture(url, file.name);
  }
  const text = await blob.slice(0, previewLimit).text();
  const page = el("div", "");
  if (blob.size > previewLimit) page.append(el("small", "", "First 64 KiB only"));
  // Attachments are not local authored Markdown. Never run or typeset them.
  page.append(el("pre", "dk-plain", text));
  return page;
}
function preview(file, signal) {
  const box = el("div", "dk-attachment");
  const head = el("div", "dk-caption");
  head.append(el("b", "", file.name), el("small", "", `${file.mimeType} · ${file.size.toLocaleString()} bytes`));
  box.append(head);
  if (!imageTypes.has(file.mimeType) && !file.mimeType.startsWith("text/")) return box;
  const show = button("Preview", async () => {
    show.disabled = true;
    show.textContent = "Reading…";
    try {
      const surface = await load(file, signal);
      if (signal.aborted) return;
      box.append(surface);
      show.remove();
      surface.scrollIntoView({ block: "nearest" });
    } catch {
      show.disabled = false;
      show.textContent = "Unavailable · Retry";
    }
  });
  head.append(show);
  return box;
}
function attachments(ids, signal) {
  const panel = el("section", "dk-attached");
  for (const id of ids) {
    const wait = el("p", "", "Reading attachment details…");
    panel.append(wait);
    void (async () => {
      try {
        const file = await pi.api.attachmentMetadata({ id }, { signal });
        if (file.id !== id) throw Error("Wrong attachment");
        if (!signal.aborted) wait.replaceWith(preview(file, signal));
      } catch {
        wait.textContent = "Attachment unavailable. Check access in Apple Pi.";
      }
    })();
  }
  return panel;
}
// Native Markdown preserves tables, diagrams and view fences. The host Entry
// component fetches an entire trajectory for each excerpt, so instead reuse
// only displayable blocks from this page. The host link is authoritative for
// interactive choices and other actions that require an original location.
function reading(body, rich, signal) {
  const page = el("div", "dk-reading-page");
  for (const child of body.children) {
    if (child.matches(".dk-words")) {
      if (rich && pi.render) {
        const mount = el("div", "dk-formatted");
        page.append(mount);
        pi.render(mount, { type: "Markdown", props: { text: child.textContent } });
        signal.addEventListener("abort", () => pi.render(mount, null), { once: true });
      }
      page.append(el("pre", "dk-plain", child.textContent));
    }
    if (child.matches(".dk-error,details")) page.append(child.cloneNode(true));
  }
  return page;
}
function quote(page, card, leave, cite, signal) {
  const b = button("Quote selection", null);
  b.hidden = true;
  b.onmousedown = (e) => e.preventDefault();
  document.addEventListener(
    "selectionchange",
    () => {
      b.hidden = true;
      const source = selected(page);
      if (!source) return;
      const { hit } = source;
      b.hidden = false;
      b.disabled = !hit || hit.quote.length > 4000;
      b.textContent = !hit ? "Select in Plain" : b.disabled ? "Select ≤ 4,000 characters" : "Quote selection";
      b.onclick = () => {
        leave();
        cite([card], clipping([card], [hit.quote]));
      };
    },
    { signal },
  );
  return b;
}
function switcher(stage, panes, start) {
  const tabs = el("div", "dk-switcher");
  for (const [label, pane] of panes) {
    const tab = button(label, () => {
      for (const b of tabs.children) b.setAttribute("aria-pressed", String(b === tab));
      for (const [, node] of panes) node.hidden = node !== pane;
      stage.scrollTop = 0;
      window.getSelection()?.removeAllRanges();
    });
    stage.append(pane);
    tabs.append(tab);
  }
  tabs.children[start]?.click();
  return tabs;
}
function show({ body, card, info, rich, files }, api, focus) {
  const dialog = el("dialog", "dk-look private-surface");
  dialog.setAttribute("aria-label", `Quick Look · ${card.title}`);
  const controller = new AbortController(),
    { signal } = controller;
  const leave = () => {
    controller.abort();
    dialog.close();
    dialog.remove();
    api.dismiss();
  };
  api.own(leave);
  dialog.oncancel = (e) => {
    e.preventDefault();
    leave();
  };
  const close = button("×", leave, "dk-close");
  close.title = "Close Quick Look · Escape";
  close.setAttribute("aria-label", "Close Quick Look");
  const title = el("header", "");
  title.append(close, el("b", "", card.title), el("span", "", card.subtitle));
  const stage = el("section", "dk-stage");
  stage.tabIndex = 0;
  dialog.append(title, stage);
  const page = reading(body, rich, signal);
  const panes = page.children.length ? [["Entry", page]] : [];
  const media = gallery(body, info, rich, files, api, leave, signal);
  if (media.children.length) panes.push(["Files & images", media]);
  panes.push(["Details", metadata(info, card)]);
  const tabs = switcher(stage, panes, focus && page.children.length ? 1 : 0);
  stage.before(tabs);
  const foot = el("footer", "");
  if (rich && page.querySelector(".dk-formatted")) {
    const plain = button("Plain", () => {
      const on = page.classList.toggle("dk-original");
      plain.textContent = on ? "Rich" : "Plain";
      tabs.firstChild.click();
    });
    foot.append(plain);
  }
  const original = button("Original ↗", () => pi.open(card.ref));
  original.title = `Original record and interactive choices · ${card.ref}`;
  foot.append(
    quote(page, card, leave, api.cite, signal),
    button("Cite", () => {
      leave();
      api.cite([card]);
    }),
    original,
  );
  dialog.append(foot);
  document.body.append(dialog);
  dialog.showModal();
  if (focus instanceof HTMLElement)
    media.querySelectorAll(".dk-plate")[focus.dataset.slide]?.scrollIntoView({ block: "nearest" });
}
export function quickLook(options, cite) {
  let close;
  const api = {
    options,
    cite,
    own(fn) {
      close = fn;
    },
    dismiss() {
      close = undefined;
    },
  };
  function decorate(row, body, card, tools, rich) {
    const files = rich ? pins(body.querySelectorAll(".dk-words")) : [];
    const info = facts(row);
    const open = (focus) => show({ info, body, card, rich, files }, api, focus);
    const look = button("Look", () => open(false), "dk-inspect");
    look.title = "Quick Look · read full size and inspect entry details";
    tools.append(look);
    if (files.length) body.append(rack(files, options, () => {}));
    for (const [index, b] of body.querySelectorAll(".dk-picture").entries()) {
      b.dataset.slide = index;
      b.title = "Quick Look · enlarge image";
      b.onclick = () => open(b);
    }
    const notice = body.querySelector(".dk-attachments");
    if (notice && rich) {
      const count = row.entry.details.attachments.length;
      notice.replaceWith(button(`${count} attached · Inspect…`, () => open(true), "dk-attachments"));
    }
  }
  return { decorate, close: () => close?.() };
}

function selected(page) {
  const selection = window.getSelection();
  if (selection?.rangeCount !== 1 || selection.isCollapsed) return;
  const node = selection.getRangeAt(0).commonAncestorContainer;
  const root = (node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement)?.closest(".dk-formatted,.dk-plain");
  if (!root || !page.contains(root)) return;
  const plain = root.matches(".dk-plain") ? root : root.nextElementSibling;
  const hit = captureQuote(root, plain.textContent, selection);
  return { hit };
}
function gallery(body, info, rich, files, api, leave, signal) {
  const media = el("div", "dk-media");
  for (const node of body.querySelectorAll(":scope > .dk-picture")) {
    const ref = node.dataset.imageRef;
    const plate = picture(node.firstChild.src, "Image");
    const open = button("Annotate ↗", () => pi.open(ref));
    open.title = `Open ${ref} in Apple Pi`;
    const cite = button("Cite image", () => {
      leave();
      api.cite([{ ref, title: `Image · #${info.seq}`, body: "", kind: "entry", subtitle: node.firstChild.alt }]);
    });
    cite.title = `Attach ${ref} to your draft`;
    plate.firstChild.append(cite, open);
    media.append(plate);
  }
  const ids = info.attachments;
  if (ids?.length && rich) {
    const id = info.messageId;
    if (Number.isSafeInteger(id) && id > 0) media.append(button("Original message ↗", () => pi.open(`message:${id}`)));
    media.append(attachments(ids, signal));
  }
  if (files.length) media.append(rack(files, api.options, leave));
  return media;
}
