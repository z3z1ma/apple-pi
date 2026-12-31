import { appSubjects } from "./lightbox-sources.js";
import { el, button } from "./panes.js";

function field(type, label, max, value) {
  const row = el("label", "", label),
    input = el("input", "");
  input.type = type;
  input.value = String(value);
  input.min = "0";
  input.max = String(max);
  input.required = true;
  row.append(input);
  return { row, input };
}
const letter = (index) => (index ? "B" : "A");
const title = (p, i) => `${letter(i)} · ${p.title} (${p.w} × ${p.h})`;
const position = (n) => `#${n.number} · ${n.x}, ${n.y} px`;
const quote = (text) => text.replace(/^/gm, "> ");
function describe(p, i) {
  const lines = [title(p, i), p.detail, p.ref || "Local to this visit · Image not attached"];

  const marks = p.notes.map((n) => `${position(n)}\n${quote(n.text)}`);
  return [quote(lines.join("\n")), ...marks].join("\n");
}
function subjectPicker(dialog, prior, changed) {
  const row = el("label", "lx-subject", "App under review"),
    select = el("select", "");
  select.add(new Option("None · images only", ""));
  if (prior?.ref) select.add(new Option(prior.name, prior.ref, true, true));
  row.append(select);
  dialog.append(row);
  select.onchange = changed;
  if (window.applePi?.sql)
    void appSubjects()
      .then((rows) => {
        for (const a of rows) {
          const ref = `file:${a.path}@${a.revision}`;
          if (ref === prior?.ref) continue;
          const option = new Option(`${a.name} · ${a.revision.slice(7, 15)}`, ref);
          option.title = ref;
          select.add(option);
        }
      })
      .catch(() => select.add(new Option("App list unavailable", "")));
  else row.hidden = true;
  return select;
}
function handoff(pair, message, subject) {
  const body = [
    message.trim(),
    subject ? `App under review (observed revision, not proof of capture):\n${quote(subject)}` : "",
    "Gallery review · x, y in source pixels from top left (0, 0)",
    ...pair.map(describe),
  ]
    .filter(Boolean)
    .join("\n\n");
  const refs = [...new Set(pair.map((p) => p.ref).filter(Boolean))];
  if (subject) refs.push(subject);
  return { body, refs };
}
function markForm(plate, n, dialog, save) {
  // The app iframe blocks form submission before a submit event can fire.
  const form = el("div", "lx-editor");
  const x = field("number", "X", plate.w - 1, n.x),
    y = field("number", "Y", plate.h - 1, n.y);
  const coords = el("div", "lx-coords");
  const text = el("textarea", "");
  text.placeholder = "What should change here?";
  text.setAttribute("aria-label", "Review note");
  text.required = true;
  text.maxLength = 2000;
  text.value = n.text || "";
  text.oninput = () => text.setCustomValidity("");
  const confirm = el("button", "lx-primary", n.number ? "Save changes" : "Add mark");
  const actions = el("div", "lx-actions");
  if (n.number) {
    const remove = button(
      "Remove",
      () => {
        remove.textContent = "Confirm removal";
        remove.onclick = () => save(null);
      },
      "lx-remove",
    );
    remove.type = "button";
    actions.append(remove);
  }
  actions.append(confirm);
  coords.append(x.row, y.row, el("small", "", "Source pixels from top left"));
  form.append(coords, text, actions);
  confirm.onclick = () => {
    if (!x.input.reportValidity() || !y.input.reportValidity()) return;
    if (!text.value.trim()) {
      text.setCustomValidity("Write a note before saving.");
      text.reportValidity();
      return;
    }
    save({ x: x.input.valueAsNumber, y: y.input.valueAsNumber, text: text.value.trim() });
  };
  dialog.append(form);
  text.focus();
}
function evidence(p, i, edit, locate) {
  const section = el("section", "lx-proof");
  const head = el("div", "lx-evidence");
  head.append(p.thumb.cloneNode(), el("strong", "", title(p, i)));
  const add = button("+ Mark", () => edit(p, { x: Math.floor(p.w / 2), y: Math.floor(p.h / 2) }));
  add.title = "Enter a position in pixels";
  head.append(add);
  section.append(head, el("p", "", p.detail));
  const open = (ref, label) => {
    if (!window.applePi?.open) return;
    const link = button(label, () => window.applePi.open(ref), "lx-link");
    link.title = ref;
    section.append(link);
  };
  if (p.ref) {
    section.append(el("code", "", p.ref));
    open(p.ref, "Open source ↗");
  } else section.append(el("small", "", "Local to this visit · Image not attached"));
  if (p.related) open(p.related, "Related record ↗");
  for (const n of p.notes) {
    const row = el("div", "lx-note");
    const focus = button(position(n), () => locate(p, n));
    focus.title = "Centre on this point";
    row.append(
      focus,
      button("Edit", () => edit(p, n)),
      el("p", "", n.text),
    );
    section.append(row);
  }
  return section;
}
export function notebook(state, open, stage, update) {
  let serial = 0;
  const drafts = new Map();
  function edit(p, n, back = false) {
    const dialog = open(title(p, state.pair.indexOf(p)), "Mark position");
    markForm(p, n, dialog, (data) => {
      if (!data) p.notes.splice(p.notes.indexOf(n), 1);
      else if (n.number) Object.assign(n, data);
      else p.notes.push({ ...data, number: ++serial });
      update();
      dialog.close();
      if (back) review();
    });
  }
  function review() {
    const dialog = open("Review & draft", "This pair · Notes last for this visit");
    const pair = state.pair.slice();
    const key = JSON.stringify(pair.map((p) => p.key));
    const columns = el("div", "lx-columns");
    const locate = (p, n) => {
      dialog.close();
      stage.focus(p, n);
    };
    const revise = (p, n) => edit(p, n, true);
    columns.append(...pair.map((p, i) => evidence(p, i, revise, locate)));
    const message = el("textarea", "");
    message.placeholder = "Add context or ask for a revision…";
    message.setAttribute("aria-label", "Message to include");
    const prior = drafts.get(key);
    message.value = prior?.message ?? "";
    const preview = el("details", ""),
      body = el("pre", "");
    preview.append(el("summary", "", "Preview draft with references"), body);
    const footer = el("div", "lx-actions"),
      status = el("span", "", "Choose recipients in the composer. Nothing is sent here.");
    status.role = "status";
    const subject = subjectPicker(dialog, prior, () => message.oninput());
    message.oninput = () => {
      drafts.set(key, { message: message.value, ref: subject.value, name: subject.selectedOptions[0].text });
      body.textContent = handoff(pair, message.value, subject.value).body;
    };
    body.textContent = handoff(pair, message.value, subject.value).body;
    const offer = button(
      "Offer draft ↗",
      () => {
        const packet = handoff(pair, message.value, subject.value);
        try {
          window.applePi.draft(packet.body, { refs: packet.refs });
          status.textContent = "Check text and recipients in the composer before sending.";
        } catch (error) {
          status.textContent = error.message;
        }
      },
      "lx-primary",
    );
    if (!window.applePi?.draft) {
      offer.disabled = true;
      status.textContent = "Outside Apple Pi · Select the preview text to copy.";
      preview.open = true;
    }
    footer.append(status, offer);
    subject.parentElement.before(columns);
    dialog.append(message, preview, footer);
  }
  return { edit, review };
}
