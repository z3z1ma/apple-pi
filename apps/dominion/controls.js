const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const ally = (e) => e.owner === 1 && e.ship;
const yard = (e) => e.owner === 1 && e.kind === "shipyard" && e.progress >= 1;
const aiming = (api, hit, right = false) =>
  api.mode || (right && api.selection.some(yard)) || (api.selection.some(ally) && (right || hit?.owner !== 1));
const point = (e) => ({ x: e.clientX, y: e.clientY });
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function viewpoint(api) {
  const { camera, canvas } = api;
  const initial = 42;
  let yaw = Math.atan2(12, 26),
    range,
    zoom,
    anchor,
    x,
    z;
  // Reframe a split pane while it opens, but never override manual navigation.
  function frameHome() {
    const aspect = canvas.clientWidth / Math.max(1, canvas.clientHeight);
    const offset = 1.65 * clamp((1.25 - aspect) / 0.45, 0, 1);
    range = zoom = clamp(38 / aspect, initial, 92);
    x = -Math.cos(yaw) * offset;
    z = Math.sin(yaw) * offset;
    pose();
  }
  function pose() {
    const pitch = Math.atan2(20, Math.hypot(12, 26)) + 0.44 * clamp((range - initial) / 96, 0, 1);
    const horizontal = Math.cos(pitch) * range;
    camera.position.set(x + Math.sin(yaw) * horizontal, Math.sin(pitch) * range, z + Math.cos(yaw) * horizontal);
    camera.lookAt(x, 0, z);
    camera.updateMatrixWorld();
  }
  function focus(cx, cz) {
    window.removeEventListener("resize", frameHome);
    x = clamp(cx, -88, 88);
    z = clamp(cz, -88, 88);
    pose();
  }
  // Keep the point under the fingers fixed even as the viewing angle changes.
  function grab(from, to, scale) {
    const before = api.ground(from.x, from.y);
    range = clamp(range * scale, 15, 145);
    pose();
    const after = api.ground(to.x, to.y);
    focus(x + before.x - after.x, z + before.z - after.z);
  }
  function wheel(e) {
    if (api.locked()) return;
    e.preventDefault();
    anchor = point(e);
    const pixels = e.deltaY * [1, 16, canvas.clientHeight][e.deltaMode];
    zoom = clamp(zoom * Math.exp(clamp(pixels * (e.ctrlKey ? 0.01 : 0.0018), -0.45, 0.45)), 15, 145);
  }
  canvas.addEventListener("wheel", wheel, { passive: false });
  function update(dt, keys) {
    const turn = keys("e", "q"),
      dz = keys("-", "+");
    yaw += turn * dt * 1.65;
    const right = keys("d", "a"),
      down = keys("s", "w");
    if (!(turn || right || down || dz || zoom !== range)) return;
    const step = (dt * range * 0.79) / Math.max(1, Math.hypot(right, down));
    focus(
      x + step * (Math.cos(yaw) * right + Math.sin(yaw) * down),
      z + step * (Math.cos(yaw) * down - Math.sin(yaw) * right),
    );
    if (dz) {
      zoom = clamp(zoom * Math.exp(dt * 1.55 * dz), 15, 145);
      anchor = { x: canvas.clientWidth / 2, y: canvas.clientHeight / 2 };
    }
    if (zoom !== range) {
      const next = Math.abs(zoom - range) < 0.025 ? zoom : zoom + (range - zoom) * Math.exp(-22 * dt);
      grab(anchor, anchor, next / range);
      if (next === zoom) range = zoom;
    }
  }
  frameHome();
  window.addEventListener("resize", frameHome);
  return {
    update,
    focus(cx, cz, height = 0) {
      zoom = range;
      const back = height / Math.tan(Math.asin(camera.position.y / range));
      focus(cx - Math.sin(yaw) * back, cz - Math.cos(yaw) * back);
    },
    center: () => ({ x, z }),
    stop: () => {
      zoom = range;
    },
    drag(from, to, scale = 1) {
      grab(from, to, scale);
      zoom = range;
    },
  };
}

function commands(api, view) {
  const groups = new Map();
  let lastGroup,
    lastRecall = 0,
    lastShip,
    lastTap = 0;
  const fleet = () => api.selection.filter(ally);
  function center() {
    const chosen = api.selection;
    if (!chosen.length) return view.focus(0, 0);
    const mean = (key) => chosen.reduce((n, e) => n + e[key], 0) / chosen.length;
    view.focus(mean("x"), mean("z"), mean("y"));
  }
  function group(key, assign) {
    if (assign) {
      const ships = fleet();
      if (!ships.length) return api.toast("Select ships to form a group");
      groups.set(key, new Set(ships));
      api.toast(`Group ${key} · ${ships.length} ${ships.length === 1 ? "ship" : "ships"}`);
      return;
    }
    const ships = api.game.entities.filter((e) => groups.get(key)?.has(e) && ally(e));
    if (!ships.length) return api.toast(`Select ships and press Shift + ${key} to form this group`);
    api.select(ships);
    const now = performance.now();
    if (lastGroup === key && now - lastRecall < 420) center();
    lastGroup = key;
    lastRecall = now;
  }
  function select(ships, add) {
    if (!add) return api.select(ships);
    api.select([...new Set([...fleet(), ...ships])]);
  }
  function box(a, b, add) {
    const ships = api.game.entities.filter(ally).filter((e) => {
      const p = api.project(e);
      return p.visible && (p.x - a.x) * (p.x - b.x) <= 0 && (p.y - a.y) * (p.y - b.y) <= 0;
    });
    select(ships, add);
  }
  function choose(ship, shift) {
    const now = performance.now();
    if (lastShip === ship && now - lastTap < 360 && !shift) {
      select(
        api.game.entities.filter((e) => ally(e) && e.kind === ship.kind && api.project(e).visible),
        false,
      );
      lastShip = null;
      return;
    }
    lastShip = ship;
    lastTap = now;
    if (shift && api.selection.includes(ship)) api.select(fleet().filter((e) => e !== ship));
    else select([ship], shift);
  }
  function order(p, hit, shift) {
    // An airship can project several chart units behind its actual position.
    const { x, z } = hit && !api.defs[api.mode] ? hit : api.ground(p.x, p.y);
    const target = api.mode === "move" || api.mode === "patrol" ? null : hit;
    api.order(x, z, target ?? null, shift);
  }
  function click(p, right, shift) {
    if (right && api.mode) return api.setMode("");
    const hit = api.pick(p.x, p.y);
    if (aiming(api, hit, right)) {
      order(p, hit, shift);
    } else if (right) api.escape();
    else if (hit && ally(hit)) choose(hit, shift);
    else api.select(hit ? [hit] : []);
  }
  return { center, group, box, click };
}

const motion = new Map(
  Object.entries({ arrowdown: "s", arrowup: "w", arrowleft: "a", arrowright: "d", "=": "+", _: "-" }),
);
const modes = { m: "move", t: "attack", r: "patrol" };
const actions = { f: "fleet", x: "stop", h: "hold" };
const modified = (e) => e.altKey || e.metaKey;
function keyboard(api, view, orders, cancel) {
  const held = new Map();
  function press(key) {
    if (key === "home") view.focus(0, 0);
    else if (key === " ") orders.center();
    else if (actions[key]) api.action(actions[key]);
    else if (key === "m" && api.selection.some(yard)) api.setMode("move");
    else if (modes[key] && api.selection.some(ally)) api.setMode(modes[key]);
  }
  function shortcut(e) {
    const raw = e.key.toLowerCase();
    const key = motion.get(raw) ?? raw;
    if (/^(Digit|Numpad)[1-9]$/.test(e.code)) {
      if (!e.repeat) orders.group(e.code.at(-1), e.shiftKey || e.ctrlKey);
      return true;
    }
    if (e.ctrlKey) return false;
    if (/^[wasdqe+-]$/.test(key)) held.set(e.code, key);
    else if (key === " " && e.target.closest("button, a")) return false;
    else if (!e.repeat) press(key);
    return /^(home|[ wasdqe+fxhmtr-])$/.test(key);
  }
  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
    if (e.key === "Escape") {
      if (!e.repeat && !cancel()) api.escape();
      e.preventDefault();
      return;
    }
    if (api.locked() || modified(e)) return;
    if (e.target.closest("input,textarea,select,[contenteditable]")) return;
    if (shortcut(e)) e.preventDefault();
  });
  window.addEventListener("keyup", (e) => held.delete(e.code));
  return {
    clear: () => held.clear(),
    axis: (a, b) => {
      if (!held.size) return 0;
      const keys = new Set(held.values());
      return Number(keys.has(a)) - Number(keys.has(b));
    },
  };
}

// Native cursor hot spots stay attached to the pointer between render frames.
function reticle(hostile) {
  const color = hostile ? "#ff5366" : "#83fff3";
  const ticks = hostile ? "M7 7l5 5m10 10 5 5M7 27l5-5M22 12l5-5" : "M17 2v8m0 14v7M2 17h9m12 0h9";
  const arc = "M8 14A9.5 9.5 0 0 1 26 14M8 20A9.5 9.5 0 0 0 26 20";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" fill="none" stroke-linecap="round">
    <path d="${arc} ${ticks}" stroke="#122e41" stroke-width="4"/>
    <path d="${arc}" stroke="#ffdf94" stroke-width="2"/>
    <path d="${ticks}" stroke="${color}" stroke-width="2"/>
    <path d="M17 13l4 4-4 4-4-4Z" fill="${color}" stroke="#122e41" stroke-width="1.5"/>
  </svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 17 17, crosshair`;
}
const helm = reticle(false),
  guns = reticle(true);
function cursor(api) {
  if (!aiming(api, api.hover)) return api.hover ? "pointer" : "default";
  const attack = !api.mode || api.mode === "attack";
  return attack && api.hover?.owner === 2 && api.hover.kind !== "beacon" ? guns : helm;
}

function marquee() {
  const rect = document.createElement("div");
  rect.style.cssText = `position:fixed;display:none;pointer-events:none;box-sizing:border-box;
    border:1px solid #cbfff9;background:#28edda29;box-shadow:inset 0 0 0 1px #0f665f94,0 0 0 1px #15445485,0 0 9px #83fff99c`;
  document.body.append(rect);
  return {
    hide() {
      rect.style.display = "none";
    },
    draw(a, b) {
      Object.assign(rect.style, {
        display: "block",
        left: `${Math.min(a.x, b.x)}px`,
        top: `${Math.min(a.y, b.y)}px`,
        width: `${Math.abs(a.x - b.x)}px`,
        height: `${Math.abs(a.y - b.y)}px`,
      });
    },
  };
}

function gestures(api, view, orders) {
  const { canvas } = api;
  canvas.style.touchAction = "none";
  if (!canvas.hasAttribute("tabindex")) canvas.tabIndex = -1;
  const pointers = new Map(),
    box = marquee();
  let gesture, hover, hold, lastCursor;
  function cancel() {
    const active = !!gesture;
    clearTimeout(hold);
    gesture = null;
    hover = null;
    pointers.clear();
    box.hide();
    return active;
  }
  function span() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, length: Math.max(20, distance(a, b)) };
  }
  function start(e) {
    if (api.locked() || e.button > 2 || pointers.size >= 2) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    clearTimeout(hold);
    view.stop();
    const p = point(e),
      touch = e.pointerType === "touch";
    pointers.set(e.pointerId, p);
    if (pointers.size === 2) {
      box.hide();
      gesture = { type: "pinch", from: span() };
      return;
    }
    gesture = {
      type: "tap",
      from: p,
      button: e.button,
      touch,
      shift: e.shiftKey,
      drag: touch || e.button !== 0 ? "pan" : "box",
    };
    if (touch)
      hold = setTimeout(() => {
        if (api.defs[api.mode]) {
          gesture.type = "place";
          return;
        }
        gesture.type = "box";
        box.draw({ x: p.x - 14, y: p.y - 14 }, { x: p.x + 14, y: p.y + 14 });
      }, 420);
  }
  function move(e) {
    const p = point(e);
    hover = e.pointerType === "touch" ? null : p;
    if (!pointers.has(e.pointerId)) return;
    const previous = pointers.get(e.pointerId);
    pointers.set(e.pointerId, p);
    const g = gesture;
    if (g.type === "place") return;
    if (g.type === "pinch") {
      const current = span();
      view.drag(g.from, current, g.from.length / current.length);
      g.from = current;
      return;
    }
    if (g.type === "tap") {
      if (distance(g.from, p) < (g.touch ? 9 : 5)) return;
      clearTimeout(hold);
      g.type = g.drag;
    }
    if (g.type === "box") box.draw(g.from, p);
    else view.drag(previous, p);
  }
  function end(e) {
    if (!pointers.delete(e.pointerId)) return;
    if (pointers.size) {
      gesture = { type: "pan" };
      return;
    }
    const g = gesture,
      p = point(e);
    cancel();
    if (api.locked()) return;
    if (e.pointerType !== "touch") hover = p;
    if (g.type === "place" && document.elementFromPoint(p.x, p.y) === canvas) orders.click(p, false, false);
    if (g.type === "box") orders.box(g.from, p, g.shift);
    if (g.type === "tap" && g.button !== 1) orders.click(p, g.button === 2, g.shift);
  }
  function update() {
    const p = gesture?.type === "place" ? pointers.values().next().value : !gesture && hover;
    api.pointer = p ? api.ground(p.x, p.y) : null;
    api.hover = p ? api.pick(p.x, p.y) : undefined;
    const style = gesture?.type === "pan" ? "grabbing" : cursor(api);
    if (style !== lastCursor) canvas.style.cursor = lastCursor = style;
  }
  canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  canvas.addEventListener("pointerdown", start);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", end);
  canvas.addEventListener("pointerleave", () => {
    hover = null;
  });
  canvas.addEventListener("pointercancel", cancel);
  canvas.addEventListener("lostpointercapture", (e) => {
    if (pointers.has(e.pointerId)) cancel();
  });
  return { cancel, update };
}

export function controls(api) {
  const view = viewpoint(api);
  const orders = commands(api, view);
  const pointer = gestures(api, view, orders);
  const keys = keyboard(api, view, orders, pointer.cancel);
  function reset() {
    pointer.cancel();
    view.stop();
    keys.clear();
  }
  window.addEventListener("blur", reset);
  return {
    center: view.center,
    focus(x, z) {
      view.focus(x, z);
    },
    update(dt) {
      if (api.locked()) reset();
      else view.update(Math.min(0.08, dt), keys.axis);
      pointer.update();
    },
  };
}
