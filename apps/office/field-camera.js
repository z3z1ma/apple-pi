import "./field-camera.css";
import { button, el } from "./panes.js";
import { album } from "./workspace.js";
import { develop, filmLabel, previewFilter, stocks } from "./negative.js";

const capacity = 24;
const formats = { "3:2": 1.5, "1:1": 1, "4:5": 0.8, "65:24": 65 / 24 };
const evText = (value) => `${value > 0 ? "+" : ""}${+value.toFixed(2)} EV`;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const number = (n) => String(n).padStart(2, "0");
const pressed = (button, on) => button.setAttribute("aria-pressed", String(on));
const visiblePhotos = () => album.filter((p) => !p.deleted);
const markup = `
  <div class="fc-gate" role="group" tabindex="0" aria-label="Viewfinder. Drag or use arrow keys to look. Scroll to zoom. Space to take a photograph.">
    <div class="fc-grid"></div><div class="fc-focus"></div>
    <div class="fc-corners"><i></i><i></i><i></i><i></i></div>
    <div class="fc-curtain"></div>
    <div class="fc-countdown"></div>
  </div>
  <header class="fc-bar">
    <div class="fc-brand"><i></i>Field <span>Camera</span></div>
    <div class="fc-plate"><i></i><span class="fc-place"></span><i></i></div>
    <div class="fc-status"><span class="fc-count" aria-label="Frames used"></span><small>/ 24</small><button class="fc-close" title="Put camera away · X" aria-label="Put camera away">×</button></div>
  </header>
  <div class="fc-quick">
    <button class="fc-choose"><i></i><span></span></button>
    <button class="fc-adjust"></button>
  </div>
  <section class="fc-cassettes"><h3>Film stock</h3><div class="fc-films"></div><p class="fc-character"></p></section>
  <section class="fc-console">
    <h3>Exposure</h3>
    <div class="fc-dial"><div class="fc-grip"></div><input type="range" min="-6" max="6" value="0" step="1" class="fc-ev" title="Drag left or right to adjust exposure" aria-label="Exposure compensation in thirds of a stop"></div>
    <div class="fc-stop"><button class="fc-minus" aria-label="Reduce exposure">−</button><button class="fc-value" title="Reset exposure"></button><button class="fc-plus" aria-label="Increase exposure">+</button></div>
    <h3>Frame</h3><div class="fc-formats"></div>
    <button class="fc-guides" aria-pressed="false"><i></i>Grid</button><button class="fc-timer" aria-pressed="false" title="Self-timer · 3 seconds, 10 seconds or off"><i></i><span>Timer</span></button>
  </section>
  <div class="fc-message" role="status"></div>
  <footer class="fc-base">
    <div class="fc-optics">
      <div class="fc-scale"><div class="fc-numbers"></div><input class="fc-zoom" type="range" min="0" max="400" value="100" step="1" aria-label="Equivalent focal length in millimetres"></div>
      <div class="fc-length"></div>
    </div>
    <div class="fc-release"><button class="fc-shutter" aria-label="Take photograph" title="Take photograph · Space"><i></i></button></div>
    <div class="fc-output"><button class="fc-last" title="Play back photographs" aria-label="Play back photographs"></button><button class="fc-dark" title="Open contact sheets · Z">Darkroom <i>↗</i></button></div>
  </footer>
  <dialog class="fc-proof" aria-label="Photo playback">
    <div class="fc-print"></div>
    <div class="fc-caption"></div>
    <div class="fc-play"><button class="fc-prev" aria-label="Older photograph">‹</button><span></span><button class="fc-next" aria-label="Newer photograph">›</button><button class="fc-sheet">Darkroom ↗</button><button class="fc-live">Live view</button></div>
  </dialog>`;

// Keep the camera's optical axis in the exact centre of the live scene. Scale
// the three.js vertical FOV for this smaller gate, not the outer canvas.
function frame(root, gate, film, api) {
  const w = root.clientWidth,
    h = root.clientHeight;
  if (!w || !h) return;
  const style = getComputedStyle(gate);
  const width = Math.max(1, w - 2 * parseFloat(style.getPropertyValue("--rail")));
  const height = Math.max(1, h - 2 * parseFloat(style.getPropertyValue("--cap")));
  const ratio = formats[film.format];
  const frameHeight = Math.min(height, width / ratio);
  gate.style.height = `${frameHeight}px`;
  gate.style.width = `${frameHeight * ratio}px`;
  // 35 mm equivalent on the diagonal, including square and panoramic film.
  const sensorHeight = Math.hypot(36, 24) / Math.hypot(1, ratio);
  api.lens((360 / Math.PI) * Math.atan((sensorHeight * h) / (2 * film.focal * frameHeight)));
}
function crop(scene, gate) {
  const view = scene.getBoundingClientRect(),
    rect = gate.getBoundingClientRect();
  const dx = scene.width / view.width,
    dy = scene.height / view.height;
  const x = (rect.left - view.left) * dx,
    y = (rect.top - view.top) * dy;
  const w = rect.width * dx,
    h = rect.height * dy;
  if (!Number.isFinite(w + h) || Math.min(w, h) < 2) throw Error("The viewfinder isn't ready.");
  const scale = Math.min(1, 1600 / Math.max(w, h));
  const raw = el("canvas", "");
  raw.width = Math.round(w * scale);
  raw.height = Math.round(h * scale);
  raw.getContext("2d").drawImage(scene, x, y, w, h, 0, 0, raw.width, raw.height);
  return raw;
}
function copy(photo, max) {
  const src = photo.canvas;
  const image = el("canvas", "");
  const k = Math.min(1, max / Math.max(src.width, src.height));
  image.width = Math.max(1, Math.round(src.width * k));
  image.height = Math.max(1, Math.round(src.height * k));
  image.getContext("2d").drawImage(src, 0, 0, image.width, image.height);
  image.role = "img";
  image.setAttribute("aria-label", photo.caption || photo.title);
  return image;
}
function playback(find, api) {
  const dialog = find("proof"),
    last = find("last"),
    prev = find("prev"),
    next = find("next");
  let current;
  function show(delta = 0) {
    const photos = visiblePhotos();
    const i = clamp(photos.indexOf(current) + delta, 0, photos.length - 1);
    current = photos[i];
    if (!current) return dialog.close();
    const { film, title, caption, date } = current;
    const stock = stocks.find((s) => s.id === film?.stock);
    const settings = stock ? `${stock.name} · ${film.focal} mm · ${evText(film.ev)}` : "Quick photo";
    find("print").replaceChildren(copy(current, 1600));
    find("caption").replaceChildren(
      el("strong", "", caption || title),
      el("span", "", `${date.toLocaleTimeString()} · ${settings}`),
    );
    find("play span").textContent = `${number(photos.length - i)} / ${number(photos.length)}`;
    prev.disabled = i === photos.length - 1;
    next.disabled = i === 0;
    if (!dialog.open) dialog.showModal();
    dialog.scrollTop = 0;
  }
  last.onclick = () => {
    current = null;
    show();
  };
  prev.onclick = () => show(1);
  next.onclick = () => show(-1);
  find("sheet").onclick = () => api.darkroom(current);
  find("live").onclick = () => dialog.close();
  dialog.onkeydown = (e) => {
    if (e.key === "ArrowLeft") show(1);
    if (e.key === "ArrowRight") show(-1);
  };
  dialog.onclose = () => {
    if (dialog.open) return;
    current = null;
    find("print").replaceChildren();
  };
  return () => {
    const latest = visiblePhotos()[0];
    last.replaceChildren();
    last.hidden = !latest;
    if (latest) last.append(copy(latest, 144));
    find("count").textContent = number(album.length);
    if (dialog.open) show();
  };
}
function finder(gate, film, api, focal, clear) {
  // A trackpad/pinch often reports much less than a millimetre at a time.
  // Keep its fractional travel until it can advance the engraved scale.
  let travel = 0;
  function zoom(factor) {
    const value = clamp((film.focal + travel) * factor, 24, 135);
    travel = value - Math.round(value);
    if (Math.round(value) !== film.focal) focal(value);
  }
  const pointers = new Map();
  let span;
  function distance() {
    const [a, b] = pointers.values();
    return Math.max(1, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  }
  gate.onpointerdown = (e) => {
    if (e.button) return;
    clear();
    gate.focus({ preventScroll: true });
    gate.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, e);
    if (pointers.size === 2) span = distance();
  };
  gate.onpointermove = (e) => {
    const from = pointers.get(e.pointerId);
    if (!from) return;
    pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      const d = distance();
      zoom(d / span);
      span = d;
    } else {
      const rate = 12 / film.focal;
      api.look((e.clientX - from.clientX) * rate, (e.clientY - from.clientY) * rate);
    }
  };
  gate.onlostpointercapture = (e) => pointers.delete(e.pointerId);
  gate.onwheel = (e) => {
    e.preventDefault();
    zoom(Math.exp(-clamp(e.deltaY * (e.deltaMode ? 16 : 1), -160, 160) * 0.002));
  };
  gate.onkeydown = (e) => {
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!dir) return;
    e.preventDefault();
    const speed = (e.shiftKey ? 32 : 150) / film.focal;
    api.look(dir[0] * speed, dir[1] * speed);
  };
  return () => pointers.clear();
}
function loadStocks(find, film, change) {
  const list = find("films");
  for (const stock of stocks) {
    const label = el("canvas", "");
    label.width = 312;
    label.height = 168;
    filmLabel(label.getContext("2d"), stock);
    const slot = button(
      "",
      () => {
        film.stock = stock.id;
        change();
      },
      "fc-stock",
    );
    slot.append(label);
    slot.title = `${stock.name} · ISO ${stock.iso} · ${stock.description}`;
    slot.setAttribute("aria-label", slot.title);
    list.append(slot);
  }
  return () => {
    const index = stocks.findIndex((s) => s.id === film.stock);
    const selected = stocks[index];
    for (const [i, b] of [...list.children].entries()) pressed(b, i === index);
    find("choose span").textContent = selected.name;
    find("choose i").style.background = selected.swatch;
    find("character").textContent = selected.description;
  };
}
function optics(find, film, refresh) {
  const slider = find("zoom"),
    numbers = find("numbers");
  // The brass index travels the same distance between each pair of primes.
  const primes = [24, 35, 50, 85, 135];
  const range = (i) => primes[i + 1] - primes[i];
  function focal(value) {
    film.focal = clamp(Math.round(value), 24, 135);
    const i = primes.findIndex((_, j) => film.focal <= primes[j + 1]);
    slider.value = String((i + (film.focal - primes[i]) / range(i)) * 100);
    slider.setAttribute("aria-valuetext", `${film.focal} mm`);
    find("length").textContent = `${film.focal} mm`;
    for (const b of numbers.children) pressed(b, Number(b.textContent) === film.focal);
    refresh();
  }
  for (const n of primes) {
    const b = button(String(n), () => focal(n));
    b.title = `${n} mm`;
    numbers.append(b);
  }
  slider.oninput = () => {
    const value = Number(slider.value) / 100;
    const i = Math.min(3, Math.floor(value));
    focal(primes[i] + (value - i) * range(i));
  };
  slider.onkeydown = (e) => {
    const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[e.key];
    if (!delta) return;
    e.preventDefault();
    focal(film.focal + delta);
  };
  return focal;
}
function dials(find, film, refresh) {
  const stops = find("ev"),
    formatsBar = find("formats");
  const exposure = (delta) => {
    stops.value = String(Number(stops.value) + delta);
    film.ev = Number(stops.value) / 3;
    refresh();
  };
  stops.oninput = () => exposure(0);
  find("minus").onclick = () => exposure(-1);
  find("plus").onclick = () => exposure(1);
  find("value").onclick = () => exposure(-Number(stops.value));
  for (const name of Object.keys(formats)) {
    const key = button(name, () => {
      film.format = name;
      refresh();
    });
    formatsBar.append(key);
  }
  find("guides").onclick = () => {
    const on = find("gate").classList.toggle("fc-thirds");
    pressed(find("guides"), on);
  };
  return () => {
    for (const b of formatsBar.children) pressed(b, b.textContent === film.format);
    find("value").textContent = evText(film.ev);
    stops.setAttribute("aria-valuetext", evText(film.ev));
    find("grip").style.transform = `rotate(${film.ev * 67}deg)`;
    find("adjust").textContent = `${film.format} · ${evText(film.ev)}`;
  };
}
function release(root, api, film, find, say) {
  const shutter = find("shutter"),
    timer = find("timer"),
    gate = find("gate"),
    down = find("countdown");
  let attempt = 0,
    tick,
    delay = 0,
    pending = false;
  function cancel() {
    const wasActive = pending;
    attempt++;
    pending = false;
    clearTimeout(tick);
    down.textContent = "";
    shutter.setAttribute("aria-label", "Take photograph");
    shutter.classList.remove("fc-armed");
    return wasActive;
  }
  function expose(scene) {
    if (album.length >= capacity) return say("Roll full · Empty Trash in Photos");
    const settings = { ...film, seed: crypto.getRandomValues(new Uint32Array(1))[0] };
    const raw = crop(scene, gate);
    const canvas = develop(raw, settings);
    const title = api.locationName();
    album.unshift({ canvas, title, date: new Date(), deleted: false, film: settings });
    document.dispatchEvent(new CustomEvent("shoeboxchange"));
    api.sound("camera");
    if (!api.getReduced())
      find("curtain").animate([{ opacity: 1 }, { opacity: 1, offset: 0.26 }, { opacity: 0 }], { duration: 320 });
    say(`Frame ${number(album.length)} · ${title} · Saved for this visit`);
  }
  function run(token, seconds) {
    if (token !== attempt) return;
    if (seconds > 0) {
      down.textContent = seconds;
      tick = setTimeout(() => run(token, seconds - 1), 1000);
      return;
    }
    down.textContent = "";
    api.shutter((scene) => {
      if (token !== attempt || root.hidden) return;
      cancel();
      try {
        expose(scene);
      } catch (err) {
        say(`Could not expose frame · ${err.message}`);
      }
    });
  }
  shutter.onclick = () => {
    if (cancel()) return say("Exposure cancelled");
    if (album.length >= capacity) return say("Roll full · Empty Trash in Photos");
    pending = true;
    shutter.classList.add("fc-armed");
    shutter.setAttribute("aria-label", "Cancel exposure");
    run(attempt, delay);
  };
  timer.onclick = () => {
    cancel();
    delay = delay === 0 ? 3 : delay === 3 ? 10 : 0;
    find("timer span").textContent = delay ? `${delay} sec` : "Timer";
    pressed(timer, delay !== 0);
  };
  return cancel;
}
export function fieldCamera(root, api) {
  root.innerHTML = markup;
  const find = (cls) => root.querySelector(`.fc-${cls}`);
  const film = { format: "3:2", focal: 35, ev: 0, stock: stocks[0].id };
  const gate = find("gate");
  let started = false,
    original,
    timeout;
  const resize = () => {
    if (!root.hidden) frame(root, gate, film, api);
  };
  const updatePhotos = playback(find, api);
  const updateStock = loadStocks(find, film, () => {
    if (root.dataset.open) gate.focus({ preventScroll: true });
    panel();
    refresh();
  });
  const updateDials = dials(find, film, refresh);
  const focal = optics(find, film, resize);
  const resetInput = finder(gate, film, api, focal, () => panel());
  function refresh() {
    updateStock();
    updateDials();
    resize();
    api.canvas.style.filter = previewFilter(film.stock, film.ev);
  }
  function say(message) {
    clearTimeout(timeout);
    find("message").textContent = message;
    timeout = setTimeout(() => (find("message").textContent = ""), 3200);
  }
  function panel(name = "") {
    root.dataset.open = root.dataset.open === name ? "" : name;
    for (const key of ["choose", "adjust"]) pressed(find(key), root.dataset.open === key);
  }
  const cancel = release(root, api, film, find, say);
  function key(e) {
    if (e.metaKey || e.altKey || e.ctrlKey || find("proof").open) return;
    if (e.key === "Escape" && (root.dataset.open || cancel())) {
      gate.focus({ preventScroll: true });
      panel();
      e.preventDefault();
      return;
    }
    const controls = {
      x: api.close,
      z: () => api.darkroom(),
      c: () => find("shutter").click(),
      " ": () => find("shutter").click(),
    };
    const action = controls[e.key.toLowerCase()];
    if (!action) return;
    e.preventDefault();
    if (!e.repeat) action();
  }
  find("last").addEventListener("click", cancel, true);
  find("shutter").addEventListener("click", () => panel(), true);
  find("close").onclick = api.close;
  find("dark").onclick = () => api.darkroom();
  find("choose").onclick = () => panel("choose");
  find("adjust").onclick = () => panel("adjust");
  root.onkeydown = key;
  const change = () => {
    if (!root.hidden) updatePhotos();
  };
  const suspend = () => {
    if (document.hidden) cancel();
  };
  new ResizeObserver(resize).observe(root);
  return (on) => {
    root.hidden = !on;
    panel();
    if (!on) {
      document.removeEventListener("shoeboxchange", change);
      document.removeEventListener("visibilitychange", suspend);
      cancel();
      resetInput();
      api.canvas.style.filter = original ?? "";
      api.lens(null);
      find("proof").close();
      clearTimeout(timeout);
      find("message").textContent = "";
      return;
    }
    original = api.canvas.style.filter;
    if (!started) film.format = root.clientWidth < root.clientHeight ? "4:5" : "3:2";
    started = true;
    find("place").textContent = api.locationName();
    document.addEventListener("shoeboxchange", change);
    document.addEventListener("visibilitychange", suspend);
    focal(film.focal);
    refresh();
    updatePhotos();
    gate.focus({ preventScroll: true });
    say(
      matchMedia("(pointer:coarse)").matches
        ? "Drag to aim · Pinch to zoom"
        : "Drag to aim · Scroll to zoom · Space to shoot",
    );
  };
}
