import { button, el } from "./panes.js";
import { studies, refreshLocal } from "./lightbox-sources.js";
import { canOpen } from "./bindery-store.js";

export function sheet(root, heading) {
  const dialog = el("dialog", "bd-sheet"),
    head = el("div", "bd-heading"),
    body = el("div", "bd-scroll");
  dialog.setAttribute("aria-label", heading);
  head.append(
    el("strong", "", heading),
    button("Cancel", () => dialog.close(), "bd-key"),
  );
  dialog.append(head, body);
  root.append(dialog);
  dialog.onclose = () => dialog.remove();
  dialog.showModal();
  return { body, finish: () => dialog.close() };
}
export function confirmCut(root, heading, detail, commit) {
  const { body, finish } = sheet(root, heading);
  body.append(
    el("div", "bd-detail", detail),
    button(
      "Remove",
      () => {
        finish();
        commit();
      },
      "bd-key bd-scarlet",
    ),
  );
}

// Native textarea offsets count a CRLF pair as one code unit. Clip the
// original string, not the displayed value. No trimming or summarization.
function originalRange(text, field) {
  const { selectionStart: start, selectionEnd: end } = field;
  if (!text.includes("\r\n")) return text.slice(start, end);
  let left = start,
    right = end;
  for (const { index } of text.matchAll(/\r\n/g)) {
    if (index >= right) break;
    if (index < left) left++;
    right++;
  }
  return text.slice(left, right);
}
function selectText(source, choose) {
  const area = el("textarea", "bd-source"),
    row = el("div", "bd-row"),
    count = el("span", "bd-detail");
  area.readOnly = true;
  area.value = source;
  area.setAttribute("aria-label", "Select the exact passage to clip");
  const clip = button(
    "Clip selection",
    () => {
      update();
      if (!clip.disabled) choose(originalRange(source, area));
    },
    "bd-key bd-main",
  );
  function update() {
    const passage = originalRange(source, area);
    count.textContent = passage.length ? `${passage.length.toLocaleString()} / 2,000` : "Highlight a passage above";
    clip.disabled = !passage.trim() || passage.length > 2000 || !passage.isWellFormed();
  }
  area.onselect = area.onselectionchange = area.onkeyup = area.onpointerup = update;
  update();
  row.append(clip, count);
  if (source.length <= 2000)
    row.append(
      button(
        "Select all",
        () => {
          area.focus();
          area.select();
          update();
        },
        "bd-key",
      ),
    );
  return [area, row];
}
function passage(body, card, choose, back) {
  const { ref, title, local } = card,
    raw = String(card.body || card.subtitle || title);
  const privateOnly = !!local || !canOpen(ref);
  body.replaceChildren(
    el("strong", "bd-name", title),
    el("div", "bd-detail", ref),
    el(
      "div",
      "bd-detail",
      privateOnly
        ? "Local clipping · Excluded from the shared edition."
        : "Your selection is copied from this card, not a live source. The words and reference will appear in the publication review.",
    ),
    ...selectText(raw, (quote) => choose({ quote, ref, local: privateOnly })),
  );
  if (back) body.append(button("← Other papers", back, "bd-key"));
  body.scrollTop = 0;
  body.querySelector("textarea").focus();
}
export function clippings(root, api, add, first) {
  const { body, finish } = sheet(root, "Clip a passage");
  const choose = (attachment) => {
    finish();
    add(attachment);
  };
  function list() {
    body.replaceChildren(
      el("div", "bd-detail", "From your bag · Select one paper, then highlight the exact words you want to keep."),
    );
    for (const card of api.getBag()) {
      const row = button("", () => passage(body, card, choose, list), "bd-result");
      row.append(el("strong", "", card.title), el("span", "bd-detail", card.ref));
      body.append(row);
    }
    if (!api.getBag().length)
      body.append(el("div", "bd-name", "No papers yet. Choose Carry on a paper, then return to the Bindery."));
  }
  if (first) passage(body, first, choose, null);
  else list();
}
export function illustrations(root, api, add) {
  const { body, finish } = sheet(root, "Tip in an illustration");
  const state = { roll: studies(), pair: [] };
  refreshLocal(state, api);
  body.append(
    el(
      "div",
      "bd-detail",
      "Photos & gallery prints · A copy stays in this draft even if you empty Photos. Pictures never go to the shared shelf.",
    ),
  );
  const grid = el("div", "bd-pictures");
  if (!state.roll.some((p) => p.photo))
    body.append(el("div", "bd-detail", "For your own photos, press C on campus or X for the field camera."));
  for (const p of state.roll) {
    const row = button(
      "",
      () => {
        finish();
        add({ image: p.image });
      },
      "bd-result",
    );
    row.title = p.detail;
    row.append(p.thumb.cloneNode(), el("strong", "", p.title));
    grid.append(row);
  }
  body.append(grid);
}
