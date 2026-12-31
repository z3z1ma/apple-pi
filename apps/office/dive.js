import "./dive.css";
import { Scene } from "./graphics.js";
import { valley } from "./dive-valley.js";
import { reef } from "./dive-reef.js";
import { giants } from "./dive-giants.js";
import { fish } from "./dive-fish.js";
import { song } from "./dive-song.js";
import { sea } from "./dive-sea.js";
import { swim } from "./dive-swim.js";
import { lens } from "./dive-lens.js";

function atoll(panel, api) {
  const root = document.createElement("div");
  root.className = "dive-stage";
  const surface = document.createElement("div");
  surface.className = "dive-surface";
  surface.tabIndex = 0;
  surface.setAttribute("role", "group");
  surface.setAttribute(
    "aria-label",
    "Sea Glass Atoll. WASD to swim, space to rise, shift to descend. Drag or arrows to look. F for photo, L for log, Escape to leave.",
  );
  root.append(surface);
  panel.append(root);
  const ctx = {
    scene: new Scene(),
    root,
    surface,
    api,
    pose: { x: 0, y: -7, z: 16, yaw: 0, pitch: -0.22, fov: 62 },
    zoom: 1,
    blocked: false,
    targets: [],
    rocks: [],
    moving: [],
  };
  valley(ctx.scene);
  const garden = reef(ctx);
  const animals = giants(ctx);
  const schools = fish(ctx);
  const jellies = song(ctx);
  // Water lighting is applied to the finished world, not the campus scene.
  const water = sea(ctx);
  ctx.swim = swim(ctx);
  const cameraKit = lens(ctx);
  let elapsed = 0,
    width,
    height;

  function show(on) {
    ctx.swim.show(on);
    cameraKit.show(on);
    if (on) {
      width = height = 0;
      surface.focus({ preventScroll: true });
    }
  }
  function tick(_time, dt) {
    if (ctx.blocked) return ctx.pose;
    dt = Math.max(0, dt);
    elapsed += dt;
    // Resolve against this frame's wings and shell before moving the eye.
    // Small fish and jellies then steer away from the new eye position.
    animals.tick(elapsed, dt);
    ctx.pose = ctx.swim.tick(elapsed, dt);
    garden.tick(elapsed, dt);
    schools.tick(elapsed, dt);
    jellies.tick(elapsed, dt);
    water.tick(elapsed, dt);
    cameraKit.tick(elapsed, dt);
    return ctx.pose;
  }
  function draw(renderer, camera, frame) {
    // The log pauses the dive. Leave the last frame beneath the paper,
    // repainting only if a resize cleared the shared canvas.
    const canvas = renderer.domElement;
    if (ctx.blocked && width === canvas.width && height === canvas.height) return;
    width = canvas.width;
    height = canvas.height;
    water.draw(renderer, camera, frame);
    renderer.render(ctx.scene, camera);
    // Read photos here, before the WebGL drawing buffer is presented.
    cameraKit.draw(renderer, camera, frame);
  }
  return { show, tick, draw };
}

// One suspended dive per page: visiting the atoll again restores the same
// reef, log and point in the animals' migration, without paying for a rebuild.
export function dive(root, api) {
  let visit;
  function show(on) {
    root.hidden = !on;
    if (on) visit ??= atoll(root, api);
    visit?.show(on);
  }
  show.tick = (time, dt) => visit.tick(time, dt);
  show.draw = (renderer, camera, frame) => visit.draw(renderer, camera, frame);
  return show;
}
