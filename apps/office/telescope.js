import "./telescope.css";
import { credit } from "./telescope-sky-atlas.js";
import { sky, targets, ephemeris, projection } from "./telescope-sky.js";
import { work } from "./telescope-work.js";
import { album } from "./workspace.js";

const icons = {
  sky: "M12 2l2.5 7.5L22 12l-7.5 2.5L12 22l-2.5-7.5L2 12l7.5-2.5Z",
  work: "M6 7l11 3m0 3-6 5M5 9l3 8M8 6a3 3 0 1 0-6 0 3 3 0 1 0 6 0M22 11a3 3 0 1 0-6 0 3 3 0 1 0 6 0M12 19a3 3 0 1 0-6 0 3 3 0 1 0 6 0",
  photo: "M3 7h5l2-3h4l2 3h5v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  exit: "M5 5l14 14M5 19L19 5",
  search: "M16 16l5 5M18 10a8 8 0 1 0-16 0 8 8 0 1 0 16 0",
  moon: "M19 17A10 10 0 0 1 8 3a10 10 0 1 0 12 14Z",
  lines: "M3 17l5-11 8 9 5-11M1 17h4m1-11h4m4 9h4m1-11h4",
  labels: "M4 8V4h16v4M12 4v16M8 20h8",
  grid: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2q-9 10 0 20 9-10 0-20Z",
  hide: "M3 8V3h5m8 0h5v5m0 8v5h-5m-8 0H3v-5",
  home: "M12 1v6m0 10v6M1 12h6m10 0h6M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
};
const icon = (key) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
const button = (id, label, title = label) =>
  `<button class="ts-${id}" title="${title}" aria-label="${label}">${icon(id)}<span>${label}</span></button>`;
const mast = `<header class="ts-head">
  <div class="ts-mark"><svg viewBox="0 0 48 48" aria-hidden="true"><circle cx="24" cy="24" r="18"/><ellipse cx="24" cy="24" rx="25" ry="6" transform="rotate(-35 24 24)"/><path d="M24 3l3 18 9 3-9 3-3 18-3-18-9-3 9-3Z" fill="currentColor"/></svg><div>Summit <em>Observatory</em></div></div>
  <nav aria-label="Chart">${button("sky", "Sky")}${button("work", "Workspace")}</nav>
  <div class="ts-actions">${button("photo", "Photo", "Save chart to Photos · C")}${button("exit", "Leave observatory", "Leave observatory · Esc")}</div>
</header>`;
const field = `<section class="ts-field">
  <canvas class="ts-lens" tabindex="0" aria-label="Celestial atlas. Drag or use arrows to pan. Scroll, pinch or use plus and minus to zoom. Select a star or press slash for the catalogue. H hides controls."></canvas>
  <div class="ts-top">${button("search", "Find a star", "Search by name or constellation · /")}<div class="ts-coords"></div><button class="ts-date" title="Sun and Moon · UTC almanac">${icon("moon")}<span></span></button></div>
  <div class="ts-base">
    <div class="ts-hint">Drag to pan · Scroll or pinch to zoom · Pick a star</div>
    <div class="ts-rail">
      ${button("lines", "Lines", "Constellations · L")}${button("labels", "Names", "Labels · N")}${button("grid", "Grid", "Equatorial grid · G")}
      <div class="ts-focuser"><button class="ts-minus" aria-label="Zoom out">−</button><input class="ts-scale" type="range" min="0" max="1000" aria-label="Magnification"/><output class="ts-angle" title="Vertical field of view"></output><button class="ts-plus" aria-label="Zoom in">+</button></div>
      ${button("home", "Reset", "Return to Orion · Home")}${button("hide", "Hide", "Hide controls · H · Tap to restore")}
    </div>
  </div>
</section>`;
const side = `<aside class="ts-side" hidden>
  <div class="ts-heading"><b></b><button class="ts-dismiss" aria-label="Close panel" title="Close panel · Esc">${icon("exit")}</button></div>
  <section class="ts-catalog" hidden>
    <input class="ts-query" type="search" aria-label="Name or constellation" placeholder="Name or constellation…" autocomplete="off" spellcheck="false"/>
    <div class="ts-results"></div>
  </section>
  <section class="ts-detail" hidden>
    <h2></h2><div class="ts-type"></div><p></p><div class="ts-position"></div>
    <div class="ts-row"><button class="ts-back">Catalogue</button><button class="ts-aim">Centre & zoom</button></div>
  </section>
  <section class="ts-almanac" hidden>
    <h2>Sun & Moon</h2><p>Approximate positions seen from Earth’s centre, not a local horizon.</p>
    <label>UTC <input type="datetime-local" min="1900-01-01T00:00" max="2100-12-31T23:59"/></label>
    <div class="ts-row"><button class="ts-earlier">−1 day</button><button class="ts-now">Now</button><button class="ts-later">+1 day</button></div>
    <div class="ts-row"><button class="ts-solar">Track Sun</button><button class="ts-lunar">Track Moon</button></div>
    <div class="ts-phase"></div>
    <input class="ts-sweep" type="range" min="-15" max="15" value="0" aria-label="Days from chosen date"/>
    <div class="ts-ends"><span></span><span></span></div>
    <p class="ts-caution" hidden>Never look at the Sun through an unfiltered telescope.</p>
  </section>
  <footer>XHIP · d3-celestial / Olaf Frohn · J2000<br>Deep sky illustrations are symbolic.</footer>
</aside>`;
const initial = { ra: 84, dec: 0, fov: 68 };
const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const wrap = (a) => ((a % 360) + 360) % 360;
const pad = (n) => String(n).padStart(2, "0");
function coords({ ra, dec }) {
  const m = Math.round(wrap(ra) * 4) % 1440;
  return `RA ${pad(Math.floor(m / 60))}ʰ ${pad(m % 60)}ᵐ   DEC ${dec < 0 ? "−" : "+"}${Math.abs(dec).toFixed(1)}°`;
}
const focus = (el) => el.focus({ preventScroll: true });
const press = (el, on) => el.setAttribute("aria-pressed", String(on));
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const stopScale = (fov) => Math.log(130 / fov) / Math.log(130 / 8);

// Hold the star under the pointer steady as the focal length changes.
// The optical axis stays north-up. For a ray (a,b,c) in the local chart,
// its polar component is a sin(dec) + c cos(dec). Close to a pole the
// ray may have no nearby north-up solution; zoom about centre instead.
function anchor(lens, view, fov, pointer) {
  const box = lens.getBoundingClientRect();
  const x = pointer.clientX - box.left,
    y = pointer.clientY - box.top;
  const plane = (state) => projection(box.width, box.height, state);
  const target = plane(view).unproject(x, y);
  const { a, c } = plane({ ra: 0, dec: 0, fov }).ray({}, x, y);
  const rad = Math.PI / 180;
  const sin = Math.sin(target.dec * rad) / Math.hypot(a, c);
  if (!(Math.abs(sin) <= 1)) return;
  const latitude = Math.asin(sin),
    offset = Math.atan2(c, a);
  let nearest = Math.min(28, 3 * Math.abs(fov - view.fov)),
    result;
  for (const root of [latitude, Math.PI - latitude]) {
    const dec = wrap((root - offset) / rad + 180) - 180;
    if (Math.abs(dec) > 90) continue;
    const east = plane({ ra: 0, dec, fov }).unproject(x, y).ra;
    const delta = wrap(target.ra - east - view.ra + 180) - 180;
    const step = Math.hypot(delta, view.dec - dec);
    if (step < nearest) {
      nearest = step;
      result = { ra: wrap(view.ra + delta), dec };
    }
  }
  if (result) Object.assign(view, result);
}

// Coalesce drag, pinch, wheel and resize events. The chart is static at rest.
function mount(q, api, view) {
  const lens = q("lens"),
    chart = sky(lens),
    scale = q("scale");
  let frame, flight;
  function draw() {
    if (!lens.clientHeight || !lens.clientWidth) return;
    chart.draw(view);
    q("coords").textContent = coords(view);
    scale.value = String(Math.round(1000 * stopScale(view.fov)));
    const angle = `${view.fov.toFixed(1)}°`;
    scale.setAttribute("aria-valuetext", angle + " field of view");
    q("angle").textContent = angle;
  }
  function paint() {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  }
  function stop() {
    cancelAnimationFrame(flight);
  }
  function fly({ ra, dec }, fov) {
    stop();
    const from = { ...view },
      delta = wrap(ra - from.ra + 180) - 180;
    const start = performance.now(),
      arc = Math.hypot(delta, dec - from.dec);
    const duration =
      api.getReduced() || matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : Math.min(1050, 300 + arc * 4);
    function glide(now) {
      const t = duration ? clamp((now - start) / duration, 0, 1) : 1,
        u = t * t * (3 - 2 * t);
      view.ra = wrap(from.ra + delta * u);
      view.dec = from.dec + (dec - from.dec) * u;
      view.fov = Math.min(130, from.fov + (fov - from.fov) * u + Math.sin(Math.PI * u) * Math.min(38, arc / 3));
      draw();
      if (t < 1) flight = requestAnimationFrame(glide);
    }
    glide(start);
  }
  function move(dx, dy) {
    stop();
    if (view.tracking) lock(q, view, null);
    const span = (4 * Math.tan((view.fov * Math.PI) / 720) * 180) / Math.PI;
    const step = span / Math.max(lens.clientHeight, 1);
    view.ra = wrap(view.ra + (dx * step) / Math.max(0.23, Math.cos((view.dec * Math.PI) / 180)));
    view.dec = clamp(view.dec + dy * step, -90, 90);
    paint();
  }
  function zoom(fov, pointer) {
    stop();
    const tick = (f) => Math.floor(stopScale(f) * 7);
    const next = clamp(fov, 8, 130);
    if (tick(view.fov) !== tick(next)) api.sound("focus");
    if (view.tracking) {
      const { ra, dec } = ephemeris(view.time)[view.tracking];
      view.ra = ra;
      view.dec = dec;
    } else if (pointer && next !== view.fov) anchor(lens, view, next, pointer);
    view.fov = next;
    paint();
  }
  scale.oninput = () => zoom(130 * (8 / 130) ** (Number(scale.value) / 1000));
  q("plus").onclick = () => zoom(view.fov / 1.36);
  q("minus").onclick = () => zoom(view.fov * 1.36);
  lens.onwheel = (e) => {
    e.preventDefault();
    zoom(view.fov * Math.exp(clamp(e.deltaY * (e.deltaMode ? 0.05 : 0.0018), -0.5, 0.5)), e);
  };
  const resize = new ResizeObserver(paint);
  return {
    draw,
    paint,
    fly,
    move,
    zoom,
    chart,
    stop,
    active(on) {
      stop();
      cancelAnimationFrame(frame);
      if (on) {
        resize.observe(lens);
        paint();
      } else resize.disconnect();
    },
  };
}
function gesture(lens, scope, view, tap) {
  const points = new Map();
  let path = 0;
  function span() {
    const [a, b] = points.values();
    return Math.max(4, Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY));
  }
  lens.onpointerdown = (e) => {
    if (e.button !== 0 || points.size >= 2) return;
    focus(lens);
    lens.setPointerCapture(e.pointerId);
    points.set(e.pointerId, e);
    path = points.size > 1 ? Infinity : 0;
  };
  lens.onpointermove = (e) => {
    const prev = points.get(e.pointerId);
    if (!prev) return;
    const pinch = points.size === 2 ? span() : 0;
    points.set(e.pointerId, e);
    if (pinch) {
      const [a, b] = points.values();
      return scope.zoom((view.fov * pinch) / span(), {
        clientX: (a.clientX + b.clientX) / 2,
        clientY: (a.clientY + b.clientY) / 2,
      });
    }
    const dx = e.clientX - prev.clientX,
      dy = e.clientY - prev.clientY;
    path += Math.hypot(dx, dy);
    if (path > 4) scope.move(dx, dy);
  };
  lens.onlostpointercapture =
    lens.onpointercancel =
    lens.onpointerup =
      (e) => {
        if (!points.delete(e.pointerId) || e.type !== "pointerup" || path > 4) return;
        const box = lens.getBoundingClientRect();
        tap(e.clientX - box.left, e.clientY - box.top);
      };
  return () => points.clear();
}

function library(q, view, inspect) {
  const query = q("query"),
    results = q("results");
  function list() {
    const term = query.value.trim().toLowerCase();
    const { sun, moon } = ephemeris(view.time);
    const matches = [...targets, sun, moon].filter((t) =>
      `${t.name} ${t.group} ${t.kind}`.toLowerCase().includes(term),
    );
    // A full name (e.g. Sun) takes precedence over a substring elsewhere.
    const exact = matches.findIndex((t) => t.name.toLowerCase() === term);
    if (exact > 0) matches.unshift(...matches.splice(exact, 1));
    results.replaceChildren();
    if (!matches.length) results.textContent = "No named matches. Try Orion or Vega.";
    for (const t of matches) {
      const row = document.createElement("button"),
        caption = document.createElement("small");
      row.textContent = t.name;
      caption.textContent = t.group;
      row.append(caption);
      row.onclick = () => inspect(t);
      results.append(row);
    }
  }
  query.oninput = list;
  query.onkeydown = (e) => {
    if (e.isComposing) return;
    if (e.key === "Enter" || e.key === "ArrowDown") e.preventDefault();
    if (e.key === "Enter") results.querySelector("button")?.click();
    if (e.key === "ArrowDown") results.querySelector("button")?.focus();
  };
  return () => {
    list();
    focus(query);
    query.select();
  };
}
const day = 86400000,
  begin = Date.UTC(1900, 0),
  end = Date.UTC(2101, 0) - 60000;
function lock(q, view, id) {
  view.tracking = id;
  press(q("solar"), id === "sun");
  press(q("lunar"), id === "moon");
  q("caution").hidden = id !== "sun";
}
function calendar(q, scope, view, api) {
  const input = q("almanac input"),
    slider = q("sweep");
  let anchor = view.time;
  function set(time, sweep = false) {
    scope.stop();
    view.time = clamp(time, begin, end);
    if (!sweep) {
      anchor = view.time;
      slider.value = "0";
    }
    const bodies = ephemeris(view.time);
    if (view.tracking) {
      const { ra, dec } = bodies[view.tracking];
      view.ra = ra;
      view.dec = dec;
    }
    const { phase, illumination } = bodies;
    q("phase").textContent = `${phase} · ${Math.round(illumination * 100)}% lit`;
    q("date span").textContent = dateFormat.format(view.time);
    input.value = new Date(view.time).toISOString().slice(0, 16);
    slider.min = String(Math.max(-15, Math.ceil((begin - anchor) / day)));
    slider.max = String(Math.min(15, Math.floor((end - anchor) / day)));
    q("ends span").textContent = slider.min + " days";
    q("ends span:last-child").textContent = "+" + slider.max + " days";
    slider.setAttribute("aria-valuetext", dateFormat.format(view.time));
    q("earlier").disabled = view.time - day < begin;
    q("later").disabled = view.time + day > end;
    scope.paint();
  }
  input.onchange = () => set(input.validity.valid && input.value ? input.valueAsNumber : view.time);
  slider.oninput = () => set(anchor + Number(slider.value) * day, true);
  q("earlier").onclick = () => set(view.time - day);
  q("later").onclick = () => set(view.time + day);
  q("now").onclick = () => set(Date.now());
  function track(id) {
    if (view.tracking === id) {
      scope.stop();
      lock(q, view, null);
      return;
    }
    api.sound("star");
    lock(q, view, id);
    scope.fly(ephemeris(view.time)[id], 8);
  }
  q("solar").onclick = () => track("sun");
  q("lunar").onclick = () => track("moon");
  lock(q, view, null);
  set(view.time);
}
function drawers(q, scope, view, api) {
  const panel = q("side");
  const titles = { catalog: "Star finder", detail: "In the eyepiece", almanac: "Almanac · UTC" };
  const search = library(q, view, inspect);
  q("side footer").insertAdjacentHTML(
    "beforeend",
    "<details><summary>Sources & licence</summary><div></div></details>",
  );
  q("side details div").textContent = credit;
  function show(name) {
    if (view.tracking) lock(q, view, null);
    panel.hidden = !name;
    for (const id of Object.keys(titles)) q(id).hidden = name !== id;
    q("heading b").textContent = titles[name] ?? "";
    press(q("search"), name === "catalog");
    press(q("date"), name === "almanac");
    panel.scrollTop = 0;
    q("hint").hidden = true;
    if (name !== "detail") view.selected = null;
    scope.paint();
    if (name === "catalog") search();
    else focus(name ? q("dismiss") : q("lens"));
  }
  function inspect(t) {
    api.sound("star");
    view.selected = t.name;
    q("detail h2").textContent = t.name;
    q("type").textContent = `${t.group} · ${t.kind}${t.mag == null ? "" : ` · mag ${t.mag}`}`;
    q("detail p").textContent = t.detail;
    q("position").textContent = coords(t);
    q("aim").onclick = () => scope.fly(t, 8);
    show("detail");
    scope.fly(t, Math.min(view.fov, t.kind === "Star" ? 36 : 18));
  }
  q("search").onclick = () => show(q("catalog").hidden ? "catalog" : null);
  q("date").onclick = () => show(q("almanac").hidden ? "almanac" : null);
  q("back").onclick = () => show("catalog");
  q("dismiss").onclick = () => show();
  calendar(q, scope, view, api);
  return { show, inspect };
}
function photograph(q, api, view, scope) {
  if (album.length >= 24) return api.notice("Camera full · Empty Trash in Photos");
  scope.draw();
  const source = q("lens"),
    canvas = document.createElement("canvas");
  const scale = Math.min(1, 1600 / Math.max(source.width, source.height));
  canvas.width = Math.max(1, Math.round(source.width * scale));
  canvas.height = Math.max(1, Math.round(source.height * scale));
  canvas.getContext("2d").drawImage(source, 0, 0, canvas.width, canvas.height);
  const title = `Sky · ${coords(view)} · ${new Date(view.time).toISOString().slice(0, 16).replace("T", " ")} UTC`;
  album.unshift({ canvas, title, date: new Date(), deleted: false });
  document.dispatchEvent(new CustomEvent("shoeboxchange"));
  api.sound("camera");
  api.notice("Star chart saved to Photos for this visit");
}
function keys(q, scope, clean) {
  const buttons = {
    c: "photo",
    l: "lines",
    n: "labels",
    g: "grid",
    "/": "search",
    home: "home",
    "+": "plus",
    "=": "plus",
    "-": "minus",
  };
  const arrows = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [1, 0], ArrowRight: [-1, 0] };
  function escape(e) {
    if (q("head").hidden) clean(false);
    else if (!q("side").hidden) q("dismiss").click();
    else return;
    e.preventDefault();
  }
  function command(e) {
    const key = e.key.toLowerCase(),
      dir = arrows[e.key];
    if (dir) {
      const step = q("lens").clientHeight / 21;
      scope.move(dir[0] * step, dir[1] * step);
    } else if (key === "h") clean(!q("head").hidden);
    else if (buttons[key]) q(buttons[key]).click();
    else return;
    e.preventDefault();
  }
  const modified = (e) => e.isComposing || e.altKey || e.metaKey || e.ctrlKey;
  return (e) => {
    if (modified(e)) return;
    if (e.key === "Escape") return escape(e);
    if (e.key === "Tab" && q("head").hidden) clean(false);
    if (e.target.matches("input,summary")) return;
    if (!e.repeat || arrows[e.key]) command(e);
  };
}
function eyepiece(root, q, api) {
  const view = { ...initial, lines: true, labels: true, grid: false, time: Date.now(), selected: null };
  const scope = mount(q, api, view),
    drawer = drawers(q, scope, view, api);
  for (const name of ["lines", "labels", "grid"]) {
    press(q(name), view[name]);
    q(name).onclick = () => {
      view[name] = !view[name];
      press(q(name), view[name]);
      scope.paint();
    };
  }
  function clean(on) {
    drawer.show();
    q("head").hidden = on;
    q("top").hidden = on;
    q("base").hidden = on;
    q("chart").classList.toggle("ts-clean", on);
    focus(q("lens"));
  }
  const reset = gesture(q("lens"), scope, view, (x, y) => {
    if (q("head").hidden) return clean(false);
    const t = scope.chart.pick(x, y);
    if (t) drawer.inspect(t);
    else drawer.show();
  });
  q("hide").onclick = () => clean(true);
  q("home").onclick = () => {
    drawer.show();
    scope.fly(initial, initial.fov);
  };
  q("photo").onclick = () => photograph(q, api, view, scope);
  const handle = keys(q, scope, clean);
  let blink;
  return (on) => {
    clearTimeout(blink);
    reset();
    q("chart").hidden = !on;
    q("photo").hidden = !on;
    root.onkeydown = on ? handle : null;
    if (!on) clean(false);
    scope.active(on);
    if (on) {
      q("hint").hidden = false;
      blink = setTimeout(() => (q("hint").hidden = true), 6200);
      focus(q("lens"));
    }
  };
}
function observatory(root, api) {
  root.innerHTML = `${mast}<div class="ts-chart">${field}${side}</div><div id="workspace" hidden></div>`;
  const q = (cls) => root.querySelector(`.ts-${cls}`),
    workspace = root.querySelector("#workspace");
  const chart = eyepiece(root, q, api);
  let ideas;
  let current;
  function mode(id) {
    if (id === current) return;
    current = id;
    const atlas = id === "sky",
      trace = id === "work";
    press(q("sky"), atlas);
    press(q("work"), trace);
    if (trace) ideas ??= work(workspace, api);
    workspace.hidden = !trace;
    chart(atlas);
    ideas?.(trace);
  }
  q("sky").onclick = () => mode("sky");
  q("work").onclick = () => mode("work");
  q("exit").onclick = api.close;
  return (on) => {
    root.hidden = !on;
    if (on) api.sound("telescope");
    mode(on ? "sky" : null);
  };
}
export function telescope(root, api) {
  let show;
  return (on) => {
    if (on) show ??= observatory(root, api);
    show?.(on);
  };
}
