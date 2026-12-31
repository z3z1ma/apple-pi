import "./dive-lens.css";
import { Box3, Ray, Vector3 } from "./graphics.js";
import { diveLog } from "./dive-log.js";
import { species } from "./dive-species.js";
import { distance } from "./dive-valley.js";

// The reef is batched by patch, but each plant is contiguous in its
// index buffer. Bound runs of triangles so sighting a fish over a patch
// doesn't require testing tens of thousands of triangles every frame.
function reefSight(meshes) {
  const a = new Vector3(),
    b = new Vector3(),
    c = new Vector3(),
    hit = new Vector3();
  const ray = new Ray(),
    segment = new Box3(),
    blocks = [];
  for (const mesh of meshes) {
    const { index, attributes } = mesh.geometry;
    const vertex = (v, i) => v.fromBufferAttribute(attributes.position, index.getX(i)).add(mesh.position);
    for (let i = 0; i < index.count;) {
      const start = i,
        end = Math.min(i + 3 * 192, index.count),
        bounds = new Box3();
      while (i < end) bounds.expandByPoint(vertex(a, i++));
      blocks.push({ mesh, vertex, start, end, bounds });
    }
  }
  function crosses({ bounds, vertex, start, end }, limit) {
    if (!segment.intersectsBox(bounds) || !ray.intersectsBox(bounds)) return false;
    for (let i = start; i < end; i += 3) {
      if (
        ray.intersectTriangle(vertex(a, i), vertex(b, i + 1), vertex(c, i + 2), false, hit) &&
        hit.distanceToSquared(ray.origin) < limit
      )
        return true;
    }
    return false;
  }
  return (eye, direction, end, self) => {
    ray.set(eye, direction);
    segment.makeEmpty().expandByPoint(eye).expandByPoint(ray.at(end, hit));
    return !blocks.some((block) => block.mesh !== self && crosses(block, end * end));
  };
}

// Aim in world space, including the object centres of individually instanced
// fish. A little angular slack makes the small, darting subjects catchable.
function viewfinder(ctx) {
  const delta = new Vector3(),
    forward = new Vector3(),
    clear = reefSight(ctx.reefMeshes);
  const shortlist = [],
    center = new Vector3();
  let previous;
  function score(subject, eye, scale) {
    const radius = subject.radius;
    subject.object.getWorldPosition(delta).sub(eye);
    const depth = delta.dot(forward);
    if (depth <= 0 || depth > 22 || radius * scale < depth * 0.017) return;
    const offset = Math.sqrt(Math.max(0, delta.lengthSq() - depth * depth));
    const width = radius * 0.8 + (0.06 * depth) / scale;
    const bias = subject === previous ? 0.84 : 1;
    if (offset * bias > width) return;
    shortlist.push({ subject, weight: bias * (offset / width + 0.018 * depth) });
  }
  function visible(subject, eye) {
    subject.object.getWorldPosition(delta).sub(eye);
    const end = delta.length() - subject.radius * 0.32;
    delta.normalize();
    // Swim keeps a generous safety margin around fins and shell. Only
    // use the inner part of those moving volumes for visual occlusion.
    for (const volume of ctx.moving) {
      if (volume.id === subject.id) continue;
      const along = center.copy(volume).sub(eye).dot(delta);
      if (along > 0 && along < end && center.lengthSq() - along * along < (volume.r * 0.59) ** 2) return false;
    }
    for (let t = 0; t < end;) {
      const gap = distance(eye.x + t * delta.x, eye.y + t * delta.y, eye.z + t * delta.z);
      if (gap < 0.01) return false;
      t += gap;
    }
    return clear(eye, delta, end, subject.object);
  }
  return (camera) => {
    camera.getWorldDirection(forward);
    shortlist.length = 0;
    for (const subject of ctx.targets) score(subject, camera.position, camera.projectionMatrix.elements[5]);
    shortlist.sort((a, b) => a.weight - b.weight);
    previous = shortlist.find((item) => visible(item.subject, camera.position))?.subject;
    return previous?.id ?? null;
  };
}

function still(canvas, limit) {
  const image = document.createElement("canvas");
  const ratio = Math.min(1, limit / Math.max(canvas.width, canvas.height));
  image.width = Math.round(canvas.width * ratio);
  image.height = Math.round(canvas.height * ratio);
  image.getContext("2d").drawImage(canvas, 0, 0, image.width, image.height);
  return image;
}

const icon = (d) => `<svg aria-hidden="true" viewBox="0 0 24 24"><path d="${d}"/></svg>`;
const shell = `<svg aria-hidden="true" viewBox="0 0 42 40" class="dl-shell">
<path d="M18 34 3 17Q0 13 6 11 5 6 11 6 12 1 18 4 21 0 24 4 30 1 31 6 37 6 36 11 42 13 39 17L24 34Q21 37 18 34Z"/>
<path d="M18 30 6 11M19 29 11 6M20 28 18 4M22 28 24 4M23 29 31 6M24 30 36 11M14 30 12 35 18 34M28 30 30 35 24 34"/></svg>`;
const eye = icon("M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0");
const speaker = "M3 9h4l6-5v16l-6-5H3Z";
const book = icon("M12 6q-5-3-10-1v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14");
const camera = icon("M2 7h5l2-3h6l2 3h5v13H2ZM16 13a4 4 0 1 1-8 0 4 4 0 1 1 8 0");
const finder = icon("M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0");
const back = icon("M20 12H4m7-7-7 7 7 7");
const controls = `
  <button class="dl-place" title="Return to the entry channel · Home">${shell}<span><em>Sea Glass Atoll</em><span class="dl-gauge"></span></span></button>
  <div class="dl-tools dl-glass">
    <button title="Dive log · L" aria-label="Dive log">${book}<span>Log</span><b></b></button>
    <button title="World sound" aria-label="World sound"></button>
    <button title="Hide controls · H" aria-label="Hide controls">${eye}</button>
    <button title="Leave atoll · Escape" aria-label="Leave atoll">${back}<span>Leave</span></button>
  </div>
  <div class="dl-reticle">${finder}<span></span></div>
  <div class="dl-deck">
    <div class="dl-hint dl-glass"><span>WASD to swim · Drag to look · Space to rise · Shift to dive</span><span>Stick to swim · Drag to look · Arrows for depth</span></div>
    <div class="dl-camera dl-glass">
      <button title="Identify subject · I" aria-label="Identify subject">${finder}<span>Identify</span><strong>ID</strong><kbd>I</kbd></button>
      <button class="dl-shutter" title="Take photo · F" aria-label="Take photo">${camera}<kbd>F</kbd></button>
      <button title="Toggle zoom · Z" aria-label="Toggle zoom"><span>Zoom</span><strong>1×</strong><kbd>Z</kbd></button>
    </div>
  </div>
  <button class="dl-restore dl-glass" title="Show controls · H" aria-label="Show controls" hidden>${eye}</button>
  <div class="dl-feedback dl-glass" role="status" hidden></div>`;

function display(ctx, log) {
  const panel = document.createElement("div");
  panel.className = "dl-hud";
  panel.innerHTML = controls;
  ctx.root.append(panel);
  panel.onclick = (event) => {
    if (event.detail && !ctx.blocked && !panel.hidden) ctx.surface.focus({ preventScroll: true });
  };
  const [home, book, sound, hide, leave, identify, photo, zoom, restore] = panel.querySelectorAll("button");
  const reticle = panel.querySelector(".dl-reticle"),
    gauge = panel.querySelector(".dl-gauge");
  const feedback = panel.querySelector(".dl-feedback"),
    hint = panel.querySelector(".dl-hint");
  function toggle(hidden) {
    ctx.root.classList.toggle("dive-clear", hidden);
    restore.hidden = !hidden;
    ctx.surface.focus({ preventScroll: true });
  }
  hide.onclick = () => toggle(true);
  restore.onclick = () => toggle(false);
  leave.onclick = () => ctx.api.close();
  home.onclick = () => ctx.swim.reset();
  function updateSound() {
    const on = ctx.api.getSky().sound;
    sound.setAttribute("aria-pressed", String(on));
    sound.innerHTML = icon(speaker + (on ? "M16 8q4 4 0 8M19 5q7 7 0 14" : "M17 10l5 5m0-5-5 5"));
  }
  sound.onclick = () => {
    ctx.api.worldSound(!ctx.api.getSky().sound);
    updateSound();
  };
  zoom.onclick = () => {
    ctx.zoom = ctx.zoom === 1 ? 2 : 1;
    zoom.querySelector("strong").textContent = `${ctx.zoom}×`;
    zoom.setAttribute("aria-pressed", String(ctx.zoom === 2));
  };
  const tally = () => {
    book.querySelector("b").textContent = `${log.count}/${Object.keys(species).length}`;
  };
  let timer;
  function note(text) {
    clearTimeout(timer);
    feedback.hidden = false;
    feedback.textContent = text;
    hint.hidden = true;
    timer = setTimeout(() => {
      feedback.hidden = true;
    }, 2400);
  }
  function aim(id) {
    panel.classList.toggle("dl-focused", !!id);
    reticle.lastElementChild.textContent = id && log.known(id) ? species[id].name : "";
  }
  function show(on) {
    panel.hidden = !on;
    clearTimeout(timer);
    hint.hidden = false;
    feedback.hidden = true;
    if (!on) return;
    toggle(false);
    updateSound();
    tally();
    aim(null);
  }
  function tick() {
    const degrees = ((((-ctx.pose.yaw * 180) / Math.PI) % 360) + 360) % 360;
    const direction = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(degrees / 45) % 8];
    const reading = `${(-ctx.pose.y).toFixed(1)} m  ·  ${direction}`;
    if (gauge.textContent !== reading) gauge.textContent = reading;
  }
  return { show, tick, note, aim, tally, book, identify, photo, zoom, toggle: () => toggle(restore.hidden) };
}

function reserved(event) {
  return (
    event.defaultPrevented ||
    event.metaKey ||
    event.altKey ||
    event.ctrlKey ||
    event.isComposing ||
    event.target.matches?.("input,textarea,select,[contenteditable]") ||
    document.querySelector("dialog[open]")
  );
}

function shortcuts(actions) {
  return (event) => {
    if (reserved(event)) return;
    const key = event.key.toLowerCase();
    if (!Object.hasOwn(actions, key)) return;
    event.preventDefault();
    if (!event.repeat) actions[key]();
  };
}

export function lens(ctx) {
  let id = null,
    pending = false;
  const pick = viewfinder(ctx);
  const log = diveLog(ctx.root, () => {
    ctx.blocked = false;
    ctx.surface.focus({ preventScroll: true });
    ui.tally();
    ui.aim(id);
  });
  const ui = display(ctx, log);
  function open(subject) {
    ctx.swim.release();
    ctx.blocked = true;
    log.open(subject);
  }
  ui.book.onclick = () => open();
  ui.identify.onclick = () => {
    if (!id) return ui.note("Centre a reef animal in the sight to identify it");
    log.identify(id);
    open(id);
  };
  ui.photo.onclick = () => {
    pending = true;
  };
  const keydown = shortcuts({
    i: ui.identify.onclick,
    l: ui.book.onclick,
    f: ui.photo.onclick,
    z: ui.zoom.onclick,
    h: ui.toggle,
  });
  function show(on) {
    pending = false;
    id = null;
    if (on) window.addEventListener("keydown", keydown);
    else {
      window.removeEventListener("keydown", keydown);
      if (log.visible) log.close();
    }
    ui.show(on);
  }
  function save(canvas) {
    try {
      const image = still(canvas, 1600);
      const print = image.toDataURL("image/jpeg", 0.91);
      const thumbnail = still(image, 220).toDataURL("image/jpeg", 0.82);
      if (!log.capture(id, print, thumbnail)) return ui.note("Log full · Remove a photo to make room");
      ui.tally();
      ui.aim(id);
      ui.note(id ? `Photo saved · ${species[id].name}` : "Photo saved to dive log");
    } catch {
      ui.note("Could not save photo · Try again");
    }
  }
  function draw(renderer, camera) {
    if (ctx.blocked) return;
    const focus = pick(camera);
    if (id !== focus) {
      id = focus;
      ui.aim(id);
    }
    if (pending) {
      pending = false;
      save(renderer.domElement);
    }
  }
  return { show, draw, tick: ui.tick };
}
