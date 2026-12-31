import { clipping } from "./desk-clippings.js";
import { el, button } from "./panes.js";

// The address book can change while a visit is open. A draft is addressed
// by name, so check the identity again at handoff, never on a timer.
async function offer(person, saved, field, note, send) {
  const message = field.value;
  const refs = saved.refs;
  const { id, name } = person;
  field.readOnly = true;
  if (send === document.activeElement) field.focus({ preventScroll: true });
  send.disabled = true;
  note.textContent = "Checking recipient…";
  try {
    const { trajectories } = await window.applePi.state();
    if (!note.isConnected || note.closest("[hidden],[inert]") || field.value !== message || saved.refs !== refs) return;
    const recipient = trajectories.find((t) => t.id === id);
    if (recipient?.name !== name || recipient.retired_at) throw Error("Recipient changed. Meet again before drafting.");
    window.applePi.draft(message, { to: [recipient.name], refs: refs.map((item) => item.ref) });
    note.textContent = "Review in Apple Pi. Use keeps this recipient; Append keeps your earlier recipients.";
  } catch (error) {
    note.textContent = error.message;
  } finally {
    field.readOnly = false;
    send.disabled = !field.value.trim();
  }
}

function label(item) {
  const title = el("span", "", item.title);
  title.title = item.title;
  title.append(el("code", "", item.ref));
  return title;
}
function attach(saved, item) {
  if (saved.refs.some((r) => r.ref === item.ref)) return;
  saved.refs = [...saved.refs, { ref: item.ref, title: item.title }];
}
function unclip(saved, item) {
  saved.refs = saved.refs.filter((r) => r.ref !== item.ref);
}
function attachments(box, saved, field, note) {
  box.replaceChildren();
  if (saved.refs.length > 1) box.append(el("small", "", `${saved.refs.length} attached references`));
  for (const item of saved.refs) {
    const strip = el("div", "en-strip");
    const remove = button("Remove", () => {
      unclip(saved, item);
      attachments(box, saved, field, note);
      note.textContent = "";
      field.focus();
    });
    remove.setAttribute("aria-label", `Remove ${item.ref}`);
    strip.append(label(item), remove);
    box.append(strip);
  }
  box.hidden = !saved.refs.length;
}

// Carry a paper across a visit. Cite only its address, never copy a body
// from the private bag or turn a local snapshot into a workspace source.
function bagPicker(ctx, cap, page, clips, field, foot, note) {
  const { api, saved } = ctx;
  const bag = el("div", "en-pick");
  bag.hidden = true;
  const toggle = button(
    "+ From bag",
    () => {
      bag.hidden = !bag.hidden;
      foot.hidden = field.hidden = !bag.hidden;
      if (bag.hidden) {
        toggle.textContent = "+ From bag";
        attachments(clips, saved, field, note);
        field.focus();
        return;
      }
      toggle.textContent = "Done";
      note.textContent = "Review in Apple Pi before sending.";
      clips.hidden = true;
      bag.replaceChildren();
      for (const card of api.getBag()) if (!card.local) bag.append(choice(card, saved));
      const info = bag.childElementCount
        ? "Attach references only · no copies or local notes."
        : "No references in your bag. Carry a paper from a journal to bring it here.";
      bag.prepend(el("small", "", info));
    },
    "en-simple",
  );
  cap.append(toggle);
  page.append(bag);
}
function choice(card, saved) {
  const row = button(
    "",
    () => {
      if (selected()) unclip(saved, card);
      else attach(saved, card);
      row.setAttribute("aria-pressed", String(selected()));
    },
    "en-strip",
  );
  const selected = () => saved.refs.some((r) => r.ref === card.ref);
  row.setAttribute("aria-pressed", String(selected()));
  row.append(label(card));
  return row;
}
export function writeLetter(ctx, item, quote) {
  const { person, saved, back } = ctx;
  const page = el("section", "en-letter");
  const cap = el("header", "en-row");
  const to = el("strong", "", `To ${person.name}`);
  to.title = person.name;
  cap.append(button("← Journal", back, "en-simple"), to);
  const field = el("textarea", "");
  field.placeholder = `Write to ${person.name}…`;
  field.setAttribute("aria-label", field.placeholder);
  if (quote) saved.text = [saved.text, clipping([item], [quote])].filter(Boolean).join("\n\n") + "\n\n";
  field.value = saved.text;
  const clips = el("div", "en-clips");
  const note = el("small", "en-status", "Only here until you offer a draft. Only you can send it.");
  note.setAttribute("role", "status");
  if (item) attach(saved, item);
  attachments(clips, saved, field, note);
  const send = button("Draft in Apple Pi ↗", () => offer(person, saved, field, note, send), "en-primary");
  send.disabled = !field.value.trim();
  field.oninput = () => {
    saved.text = field.value;
    send.disabled = !saved.text.trim();
    note.textContent = "Review in Apple Pi before sending.";
  };
  const foot = el("footer", "en-row");
  foot.append(note, send);
  page.append(cap, clips, field, foot);
  bagPicker(ctx, cap, page, clips, field, foot, note);
  page.onkeydown = (event) => {
    if (event.key !== "Escape" || event.isComposing) return;
    event.preventDefault();
    back();
  };
  return page;
}
