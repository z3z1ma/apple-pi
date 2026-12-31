import { anchorage } from "./anchorage.js";
import { captains, radius } from "./captains.js";
import { village } from "./village.js";
import { T } from "./graphics.js";
import { building } from "./buildings.js";
import { vessel } from "./fleet.js";
import { terrain } from "./terrain.js";
import { heavens } from "./heavens.js";
import { effects } from "./effects.js";

function coordinates(api, models) {
  const { camera } = api,
    v = new T.Vector3(),
    ray = new T.Raycaster(),
    ndc = new T.Vector2(),
    sea = new T.Plane(new T.Vector3(0, 1, 0), 0);
  const cast = (x, y) => ray.setFromCamera(ndc.set((2 * x) / innerWidth - 1, 1 - (2 * y) / innerHeight), camera);
  api.ground = (x, y) => {
    cast(x, y);
    ray.ray.intersectPlane(sea, v);
    return { x: v.x, z: v.z };
  };
  api.project = (e, y = e.y || 0) => {
    v.set(e.x, y, e.z).project(camera);
    return {
      x: ((v.x + 1) * innerWidth) / 2,
      y: ((1 - v.y) * innerHeight) / 2,
      visible: Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z)) <= 1,
    };
  };
  api.pick = (x, y) => {
    cast(x, y);
    const hits = [];
    let close,
      score = 18;
    for (const [e, m] of models) {
      if (!m.visible) continue;
      const p = api.project(e, e.ship ? e.y : 1);
      const d = Math.hypot(x - p.x, y - p.y);
      if (d < score) {
        score = d;
        close = e;
      }
      ray.intersectObject(m, true, hits);
    }
    return hits[0]?.object.parent.userData.entity ?? close;
  };
}
function modelsFor(api) {
  const models = new Map();
  coordinates(api, models);
  function create(e) {
    const model = e.ship ? vessel(e.kind, e.owner === 2) : building(e.kind, e.owner === 2);
    model.userData.entity = e;
    model.userData.owner = e.owner;
    api.scene.add(model);
    models.set(e, model);
    return model;
  }
  function retire(m) {
    const e = m.userData.entity;
    api.scene.remove(m);
    models.delete(e);
    if (!e.ship) m.children[0].material.dispose();
  }
  function pose(e, t, light) {
    const m = models.get(e) ?? create(e);
    m.visible = e.visible;
    if (!m.visible) return;
    const wave = t * 1.46 + e.id;
    m.position.set(e.x, e.y + (e.ship ? Math.sin(wave) * 0.14 : 0), e.z);
    m.rotation.y = e.angle;
    if (e.ship) m.rotation.z = 0.045 * Math.sin(wave * 0.75);
    if (!e.ship) {
      m.scale.y = 0.08 + 0.92 * e.progress;
      m.children[0].material.emissiveIntensity = 1 + 3 * (1 - light);
    }
    m.userData.animate?.(t + e.id);
  }
  return (t, light) => {
    for (const [e, m] of models)
      if (e.hp <= 0 || m.userData.owner !== e.owner || !api.game.entities.includes(e)) retire(m);
    for (const e of api.game.entities) pose(e, t, light);
  };
}
function groundPlan(api) {
  let ghost;
  return () => {
    const kind = api.pointer && api.defs[api.mode] ? api.mode : null;
    if (ghost && ghost.name !== kind) {
      api.scene.remove(ghost);
      ghost.children[0].material.dispose();
      ghost = null;
    }
    if (!kind) return;
    if (!ghost) {
      ghost = building(kind);
      ghost.name = kind;
      api.scene.add(ghost);
    }
    const { x, z } = api.pointer;
    ghost.position.set(x, 0, z);
    const material = ghost.children[0].material;
    material.emissiveMap = null;
    material.transparent = true;
    material.opacity = 0.65;
    material.emissive.setHex(api.placement(kind, x, z) ? 0xc31926 : 0x0d8771);
  };
}
function screenInk(api) {
  const c = document.querySelector("#ink").getContext("2d");
  function ring(e, r, y, color, width) {
    c.beginPath();
    for (let i = 0; i <= 48; i++) {
      const a = (i * Math.PI) / 24,
        p = api.project({ x: e.x + Math.cos(a) * r, z: e.z + Math.sin(a) * r }, y);
      c.lineTo(p.x, p.y);
    }
    c.strokeStyle = "#163447aa";
    c.lineWidth = width + 2;
    c.stroke();
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke();
  }
  function label(p, text, color) {
    if (text.length > 40) text = text.slice(0, 39) + "…";
    const w = c.measureText(text).width + 18;
    c.fillStyle = "#102b3dee";
    c.beginPath();
    c.roundRect(p.x - w / 2, p.y - 11, w, 22, 4);
    c.fill();
    c.fillStyle = color;
    c.fillText(text, p.x, p.y + 4);
  }
  function path(e) {
    if (!e.orders.length) return;
    c.beginPath();
    const p = api.project(e);
    c.moveTo(p.x, p.y);
    for (const o of e.orders) {
      const q = api.project(o, 0);
      c.lineTo(q.x, q.y);
    }
    c.setLineDash([6, 5]);
    c.strokeStyle = "#fff4ae";
    c.lineWidth = 2;
    c.stroke();
    c.setLineDash([]);
  }
  function titleFor(e) {
    if (e.link) return api.signal(e.link);
    const kind = api.defs[e.kind].name;
    return e.captain ? `${captains[e.captain].name} · ${kind}` : kind;
  }
  function unit(e) {
    const selected = api.selection.includes(e),
      over = e === api.hover;
    const color = ["#fff5ce", "#84fff4", "#ff596b"][e.owner];
    if (selected) path(e);
    showManeuvers(e);
    if (selected || over) ring(e, e.r * 1.22, e.ship ? e.y - 0.5 : 0.18, over ? "#fffbc9" : color, 2);
    const p = api.project(e, e.ship ? e.y + 1.2 : e.r * 1.85 + 1.45);
    if (!p.visible) return;
    health(p, e, selected, color);
    if (e.link || over) label({ ...p, y: p.y - 14 }, titleFor(e), color);
  }
  function showManeuvers(e) {
    if (e.captain && api.rangeOf === e.captain) ring(e, radius, e.y, captains[e.captain].color, 2);
    if (e.boons)
      for (const [id, until] of Object.entries(e.boons)) {
        if (until > api.game.time)
          ring(e, e.r * 1.35, e.y - 0.2 + 0.18 * Object.keys(captains).indexOf(id), captains[id].color, 1.5);
      }
  }
  function health(p, e, selected, color) {
    const w = 44;
    if (selected || e.hp < e.max || e.progress < 1) {
      c.fillStyle = "#102b3d";
      c.fillRect(p.x - w / 2 - 1, p.y - 1, w + 2, 6);
      c.fillStyle = e.progress < 1 ? "#ffca6c" : color;
      c.fillRect(p.x - w / 2, p.y, w * (e.progress < 1 ? e.progress : e.hp / e.max), 4);
    }
  }
  function territory(i) {
    const contested = i.capture !== [0, 100, -100][i.owner];
    if (contested) ring(i, i.r * 0.7, 0.12, i.capture > 0 ? "#adffff" : "#ff6a6a", 1.8);
    const p = api.project(i, 4);
    if (!p.visible) return;
    const zoomedOut = api.camera.position.y > Math.max(43, 65000 / innerWidth);
    if ((contested || i.link || zoomedOut) && p.y > 100) caption(i, p, contested);
  }
  function caption(i, p, contested) {
    const title = i.seen ? i.name : "Uncharted";
    const detail = contested ? ` · ${Math.round(Math.abs(i.capture))}%` : "";
    const text = i.link ? api.signal(i.link) : title;
    label(p, text + detail, ["#fff5ce", "#84fff4", "#ffadb3"][i.seen ? i.owner : 0]);
  }
  return () => {
    const scale = c.canvas.width / innerWidth;
    c.setTransform(scale, 0, 0, scale, 0, 0);
    c.clearRect(0, 0, innerWidth, innerHeight);
    c.font = "600 12px system-ui";
    c.textAlign = "center";
    for (const i of api.game.islands) territory(i);
    for (const e of api.game.entities) if (e.visible) unit(e);
    if (api.pointer && api.defs[api.mode])
      ring(
        api.pointer,
        api.defs[api.mode].r,
        0.12,
        api.placement(api.mode, api.pointer.x, api.pointer.z) ? "#ff7067" : "#baffdf",
        2,
      );
  };
}
function sizing(renderer, camera) {
  const ink = document.querySelector("#ink");
  function resize() {
    const w = Math.max(1, innerWidth),
      h = Math.max(1, innerHeight),
      scale = Math.min(devicePixelRatio, 2, Math.sqrt(3400000 / (w * h)));
    renderer.setPixelRatio(scale);
    renderer.setSize(w, h, false);
    ink.width = Math.round(w * scale);
    ink.height = Math.round(h * scale);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener("resize", resize);
}
export function world(api) {
  const scene = new T.Scene(),
    camera = new T.PerspectiveCamera(38, 1, 0.3, 700);
  Object.assign(api, { scene, camera });
  const renderer = new T.WebGLRenderer({ canvas: api.canvas, antialias: true, alpha: false });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  sizing(renderer, camera);
  const harbor = anchorage(renderer);
  const land = terrain(api.game.islands);
  scene.add(land);
  const town = village(api),
    sky = heavens(scene, camera),
    models = modelsFor(api),
    effectsLayer = effects(api),
    ink = screenInk(api),
    ghost = groundPlan(api);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)");
  let light = api.night ? 0.13 : 1,
    clock = 0;
  return {
    emit: effectsLayer.emit,
    render(dt) {
      light = T.MathUtils.damp(light, api.night ? 0.13 : 1, 2.7, dt);
      clock += dt * (reduce.matches ? 0.1 : 1);
      models(clock, light);
      town(clock);
      land.userData.animate(clock);
      sky(clock, light, api.center());
      if (api.couriers) return harbor(scene, api.couriers, clock);
      ghost();
      effectsLayer.update(dt, light);
      renderer.render(scene, camera);
      ink();
    },
  };
}
