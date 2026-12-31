import "./darkroom.css";
import { filmLabel } from "./negative.js";
import { album } from "./workspace.js";
import { number, film, thumbnail, contact, proof } from "./darkroom-print.js";

const markup = `
  <header>
    <strong><i></i>Darkroom</strong>
    <div class="dr-switch"><button class="dr-print">Print</button><button class="dr-sheet">Contact sheet</button></div>
    <div class="dr-tools"><button class="dr-camera" title="Field camera · X">Camera ↗</button><button class="dr-close" aria-label="Close darkroom" title="Close · Esc">×</button></div>
  </header>
  <section class="dr-empty">
    <div class="dr-leader" aria-hidden="true"><span>35 mm</span><b>➞</b></div>
    <h2>Load the first frame.</h2>
    <p>Take a shot with the field camera, or press C on campus. Your photos stay here for this visit only.</p>
    <button class="dr-start">Open field camera ↗</button>
  </section>
  <section class="dr-stage">
    <button class="dr-prev" aria-label="Previous photo" title="Previous · ←">‹</button>
    <div class="dr-mat">
      <div class="dr-paper">
        <button class="dr-loupe" aria-label="Magnify photo" title="Click to inspect"></button>
        <input class="dr-caption" maxlength="64" aria-label="Print caption" placeholder="Write a caption…" autocomplete="off"/>
      </div>
    </div>
    <button class="dr-next" aria-label="Next photo" title="Next · →">›</button>
  </section>
  <nav class="dr-roll" aria-label="Photos, oldest first"></nav>
  <footer>
    <canvas class="dr-label" width="312" height="168" aria-hidden="true"></canvas>
    <div class="dr-notes"><b class="dr-title"></b><small class="dr-stock"></small></div>
    <div class="dr-actions">
      <button class="dr-trash" title="Move to Trash · Restore on any campus computer">Trash</button>
      <button class="dr-pin" title="Circle a frame, then choose a second to compare">Circle</button>
      <button class="dr-compare">Lightbox ↗</button>
      <button class="dr-save">Export…</button>
    </div>
  </footer>
  <dialog class="dr-export">
    <div><strong>Export PNG</strong><button class="dr-back" aria-label="Close export">×</button></div>
    <img alt="Export preview"/>
    <p>If downloads are blocked, right-click or hold the preview to save it.</p>
    <div class="dr-formats"><button class="dr-image">Photo</button><button class="dr-proof">Captioned print</button></div>
    <a download>Download PNG ↓</a>
  </dialog>`;

function exportsFor(find) {
  const dialog = find("export"),
    link = dialog.querySelector("a"),
    preview = dialog.querySelector("img"),
    formats = find("formats");
  let url;
  function clear() {
    if (url) URL.revokeObjectURL(url);
    preview.removeAttribute("src");
    link.removeAttribute("href");
    link.textContent = "Preparing…";
  }
  let token;
  function render(image, name, kind) {
    clear();
    const job = (token = Symbol());
    for (const button of formats.children) button.setAttribute("aria-pressed", String(button === find(kind)));
    image.toBlob((blob) => {
      if (job !== token || !dialog.open) return;
      if (!blob) {
        link.textContent = "Could not encode this image";
        return;
      }
      url = URL.createObjectURL(blob);
      preview.src = link.href = url;
      link.download = `${name}.png`;
      link.textContent = "Download PNG ↓";
    });
  }
  find("back").onclick = () => dialog.close();
  dialog.onclose = () => {
    if (!dialog.open) {
      clear();
      find("image").onclick = find("proof").onclick = null;
    }
  };
  return (photos, i, pin, sheet) => {
    const photo = photos[i];
    formats.hidden = sheet;
    find("image").onclick = () => render(photo.canvas, `office-${number(i)}`, "image");
    find("proof").onclick = () => render(proof(photo, i), `print-${number(i)}`, "proof");
    dialog.showModal();
    if (sheet) render(contact(photos, pin), "contact-sheet", "sheet");
    else find(photo.caption ? "proof" : "image").click();
  };
}
function magnifier(button) {
  function reset() {
    button.setAttribute("aria-pressed", "false");
    button.style.setProperty("--origin", "50% 50%");
  }
  function track(e) {
    if (!e.clientX && !e.clientY) return;
    const { left, top } = button.getBoundingClientRect();
    button.style.setProperty("--origin", `${e.clientX - left}px ${e.clientY - top}px`);
  }
  button.onpointermove = track;
  button.onclick = (e) => {
    if (button.getAttribute("aria-pressed") === "true") reset();
    else {
      track(e);
      button.setAttribute("aria-pressed", "true");
    }
  };
  return reset;
}
function details(p) {
  const dimensions = `${p.canvas.width}×${p.canvas.height}`;
  if (!p.film) return [film(p), dimensions].join(" · ");
  const { focal } = p.film,
    ev = Math.round(p.film.ev * 100) / 100;
  return `${film(p)} · ${focal} mm · ${ev > 0 ? "+" : ""}${ev} EV · ${dimensions}`;
}
export function darkroom(root, api) {
  root.innerHTML = markup;
  const find = (key) => root.querySelector(`.dr-${key}`);
  const roll = find("roll"),
    caption = find("caption"),
    loupe = find("loupe"),
    dialog = find("export");
  const save = exportsFor(find),
    reset = magnifier(loupe);
  let latest,
    photos = [],
    current,
    pin,
    sheet = false;
  function display() {
    reset();
    const { canvas } = current;
    const paper = find("paper");
    paper.style.setProperty("--ratio", canvas.width / canvas.height);
    loupe.replaceChildren(canvas);
    loupe.setAttribute("aria-label", `Magnify ${current.title} photo`);
    caption.value = current.caption || "";
    const i = photos.indexOf(current);
    find("prev").disabled = i === 0;
    find("next").disabled = i === photos.length - 1;
    find("title").textContent =
      `${number(i)}  /  ${current.title} · ${current.date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
    find("stock").textContent =
      current === pin && photos.length > 1 ? "Choose another frame to compare" : details(current);
    const label = find("label");
    label.hidden = !current.film;
    if (current.film) filmLabel(label.getContext("2d"), current.film.stock);
    const compare = pin && pin !== current;
    find("pin").textContent = pin === current ? "Uncircle" : "Circle";
    find("pin").setAttribute("aria-pressed", String(pin === current));
    find("compare").textContent = compare ? `Compare ${number(photos.indexOf(pin))} ↗` : "Lightbox ↗";
  }
  function select(item, overview = false) {
    current = item;
    sheet = overview;
    root.dataset.view = sheet ? "sheet" : "print";
    find("sheet").setAttribute("aria-pressed", String(sheet));
    find("print").setAttribute("aria-pressed", String(!sheet));
    find("stage").hidden = sheet;
    for (const action of ["trash", "pin", "compare"]) find(action).hidden = sheet;
    find("save").textContent = sheet ? "Export sheet…" : "Export…";
    if (sheet) {
      find("label").hidden = true;
      find("title").textContent = `${photos.length} ${photos.length === 1 ? "frame" : "frames"} · This visit only`;
      find("stock").textContent = "Select a frame to inspect it";
    } else display();
    const selected = roll.children[photos.indexOf(item)];
    for (const b of roll.children) b.setAttribute("aria-pressed", String(b === selected));
    selected.scrollIntoView({ block: "nearest", inline: "nearest" });
  }
  function strip() {
    const buttons = photos.map((photo, i) => {
      const b = document.createElement("button");
      b.title = `${number(i)} · ${photo.title} · ${film(photo)}${photo === pin ? " · Circled" : ""}`;
      b.setAttribute("aria-label", b.title);
      b.append(thumbnail(photo, i, photo === pin));
      b.onclick = () => select(photo);
      return b;
    });
    roll.replaceChildren(...buttons);
  }
  function load(item) {
    photos = album.filter((p) => !p.deleted).reverse();
    if (!photos.includes(pin)) pin = null;
    const empty = !photos.length;
    find("empty").hidden = !empty;
    for (const key of ["switch", "stage", "roll"]) find(key).hidden = empty;
    root.querySelector("footer").hidden = empty;
    strip();
    if (empty) {
      loupe.replaceChildren();
      current = null;
      caption.value = "";
      root.dataset.view = "empty";
      if (!root.contains(document.activeElement)) root.focus();
    } else select(photos.includes(item) ? item : photos.at(-1), sheet);
  }
  function step(n) {
    const item = photos[photos.indexOf(current) + n];
    if (item) {
      select(item, sheet);
      if (!root.contains(document.activeElement)) root.focus();
    }
  }
  caption.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) root.focus();
  };
  caption.oninput = () => {
    current.caption = caption.value;
  };
  find("prev").onclick = () => step(-1);
  find("next").onclick = () => step(1);
  find("sheet").onclick = () => select(current, true);
  find("print").onclick = () => select(current);
  find("camera").onclick = find("start").onclick = () => api.fieldCamera();
  find("close").onclick = api.close;
  find("save").onclick = () => save(photos, photos.indexOf(current), pin, sheet);
  find("pin").onclick = () => {
    pin = pin === current ? null : current;
    strip();
    select(current);
  };
  find("compare").onclick = () => {
    if (pin && pin !== current) api.lightbox(pin, current);
    else api.lightbox(current);
  };
  find("trash").onclick = () => {
    const i = photos.indexOf(current);
    current.deleted = true;
    current = photos[i + 1] || photos[i - 1];
    document.dispatchEvent(new Event("shoeboxchange"));
    api.notice("Moved to Trash · Restore on any computer");
  };
  document.addEventListener("shoeboxchange", () => {
    if (root.hidden) {
      if (!album.includes(latest)) latest = null;
      if (!album.includes(pin)) pin = null;
      if (!album.includes(current)) current = null;
      return;
    }
    dialog.close();
    load(current);
  });
  const reserved = (e) => dialog.open || e.target === caption || e.metaKey || e.ctrlKey || e.altKey;
  root.onkeydown = (e) => {
    if (reserved(e)) return;
    const key = e.key.toLowerCase();
    if (["x", "z"].includes(key)) {
      e.preventDefault();
      if (!e.repeat) (key === "x" ? api.fieldCamera : api.close)();
      return;
    }
    if (!current) return;
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
      e.preventDefault();
      step(e.key === "ArrowLeft" ? -1 : 1);
      if (roll.contains(e.target)) roll.children[photos.indexOf(current)].focus();
    }
  };
  return (on, item) => {
    root.hidden = !on;
    if (on) {
      const newest = album.find((p) => !p.deleted);
      if (newest !== latest) item ||= newest;
      if (item) sheet = false;
      load(item || current);
      root.tabIndex = -1;
      root.focus({ preventScroll: true });
    } else {
      latest = album.find((p) => !p.deleted);
      dialog.close();
      loupe.replaceChildren();
      roll.replaceChildren();
      photos = [];
    }
  };
}
