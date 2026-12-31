import { returns } from "./returns.js";
import { airwing } from "./airwing.js";
import { signals } from "./signals.js";
import "./hud.css";
import "./host.css";
import { campaign, simulation } from "./campaign.js";
import { controls } from "./controls.js";
import { world } from "./world.js";
import { host } from "./host.js";
import { hud } from "./hud.js";
import { saves } from "./saves.js";
import { audio } from "./score.js";

function sound(api) {
  const score = audio();
  score.mute(api.muted);
  for (const key of ["pointerdown", "keydown"]) window.addEventListener(key, score.enable, { capture: true });
  api.play = score.play;
  return score;
}
function interfaceFor(api, sim, score, save) {
  const nav = controls(api);
  api.center = nav.center;
  api.focus = (x, z) => nav.focus(x, z);
  const crew = host(api);
  api.openHost = crew.open;
  api.locked = () => !!api.modal;
  api.setMode = (mode) => {
    api.mode = mode;
  };
  api.select = (items) => {
    api.selection = items;
    api.mode = "";
    if (items.length) api.play("select");
  };
  const ui = hud(api),
    inbound = returns(api, crew);
  api.toast = ui.toast;
  api.escape = () => {
    if (inbound.close() || crew.escape() || ui.escape()) return true;
    if (api.mode) {
      api.mode = "";
      return true;
    }
    if (!api.selection.length) return false;
    api.select([]);
    return true;
  };
  api.link = (entity, link) => {
    if (link)
      for (const item of [...api.game.entities, ...api.game.islands]) {
        if (item.link?.type === link.type && item.link.id === link.id) delete item.link;
      }
    entity.link = link;
    save();
  };
  const actions = {
    ...sim,
    restart: (difficulty) => {
      api.game = campaign(difficulty);
      api.select([]);
      api.paused = true;
      api.speed = 1;
      api.focus(0, 0);
      save();
    },
    continue: () => {
      api.game.endless = true;
      api.game.result = "";
      api.paused = false;
      save();
    },
    pause: () => {
      api.paused = !api.paused;
      save();
    },
    night: () => {
      api.night = !api.night;
      save();
    },
    speed: (n) => {
      api.speed = n;
    },
    mute: () => {
      api.muted = !api.muted;
      score.mute(api.muted);
      save();
    },
  };
  api.action = (key, arg) => {
    actions[key]?.(arg);
    if (api.paused && ["rally", "cancel", "train", "research", "hold", "stop"].includes(key)) save();
    ui.update();
  };
  return { ui, crew, nav, inbound };
}
function dispatch(api, view, score) {
  let intensity = 0;
  api.emit = (ev) => {
    if (ev.owner === 2 && !api.visible(ev.x, ev.z)) return;
    if (["shot", "heavy", "boom"].includes(ev.type)) intensity = Math.min(1, intensity + 0.18);
    if (Number.isFinite(ev.x)) {
      const p = api.project(ev);
      view.emit(ev);
      if (p.visible || ev.owner === 1) score.play(ev.type, (p.x / innerWidth) * 2 - 1);
    } else score.play(ev.type);
  };
  return (dt) => {
    intensity = Math.max(0, intensity - dt * 0.18);
    score.mix(intensity);
  };
}
function timing(api, sim, save) {
  let remainder = 0,
    next = 10;
  function tick(dt) {
    if (api.paused || api.modal || api.game.result) return;
    remainder += dt * api.speed;
    next -= dt;
    while (remainder >= 0.05 && !api.game.result) {
      sim.tick(0.05);
      remainder -= 0.05;
    }
    api.selection = api.selection.filter((e) => e.hp > 0 && e.visible);
    if (next < 0 || api.game.result) {
      save();
      next = 10;
    }
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && !api.paused) {
      api.paused = true;
      save();
    }
  });
  return tick;
}
async function main() {
  const api = {
    canvas: document.querySelector("#world"),
    speed: 1,
    mode: "",
    selection: [],
    muted: false,
    paused: true,
    night: false,
  };
  const store = await saves(api);
  Object.assign(api, store.prefs());
  api.game = store.load() ?? campaign();
  const score = sound(api),
    sim = simulation(api, store.save),
    view = world(api);
  const { nav, ui, crew, inbound } = interfaceFor(api, sim, score, store.save);
  const radio = signals(api, crew),
    wing = airwing(api);
  const mix = dispatch(api, view, score),
    tick = timing(api, sim, store.save);
  let last = 0,
    nextUI = 0,
    nextHost = 0;
  function frame(now) {
    const dt = Math.min(0.15, (now - last) * 0.001);
    last = now;
    nav.update(dt);
    tick(dt);
    mix(dt);
    view.render(dt);
    if (now >= nextUI) {
      ui.update();
      radio();
      wing();
      inbound.update();
      nextUI = now + 90;
    }
    if (now >= nextHost) {
      crew.update();
      nextHost = now + 500;
    }
    requestAnimationFrame(frame);
  }
  frame(performance.now());
  document.querySelector("#launch").remove();
}
main().catch((error) => {
  console.error(error);
  document.querySelector("#launch div").textContent =
    `Unable to take flight. Check that WebGL 2 is enabled and reopen Dominion. ${error.message}`;
});
