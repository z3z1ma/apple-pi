import "./motion.css";
import { editor } from "./motion-edit.js";
import { stage } from "./motion-stage.js";
import { timeline } from "./motion-timeline.js";
import { catalog } from "./motion-catalog.js";
import { soundtrack } from "./motion-music.js";
import { reels } from "./motion-reels.js";
import { controls } from "./motion-controls.js";

const snap = (t) => Math.round(Math.max(0, Math.min(t, 10)) * 10) / 10;

// Advance by the elapsed time between painted frames, not by a frame count.
// A running music box takes over the clock. Falling back at any point in a
// performance continues from the last audible position without a jump.
function transport(refresh, tick, music) {
  let t = 0,
    playing = false,
    fallback = false,
    request,
    last;
  function frame(now) {
    if (!playing) return;
    request = requestAnimationFrame(frame);
    if (now - last < 40) return;
    const visual = (t + (now - last) / 1000) % 10;
    const audio = music().time();
    const drift = Math.abs(visual - (audio ?? visual));
    // After an interrupted audio context resumes, re-anchor its old clock
    // to the projected frame instead of replaying part of the film.
    if (fallback && drift > 0.1 && drift < 9.9) {
      music().seek(visual);
      t = visual;
    } else t = audio ?? visual;
    fallback = audio === null;
    last = now;
    tick();
  }
  function play() {
    if (playing) return;
    if (t === 10) t = 0;
    playing = true;
    fallback = true;
    music().play(t);
    last = performance.now();
    refresh();
    request = requestAnimationFrame(frame);
  }
  function pause() {
    if (!playing) return;
    cancelAnimationFrame(request);
    playing = false;
    music().pause();
    t = snap(t);
    refresh();
  }
  function seek(seconds) {
    pause();
    t = snap(seconds);
    tick();
  }
  return { time: () => t, playing: () => playing, play, pause, seek };
}

function studio(root, host) {
  const api = { notice: host.notice };
  Object.assign(
    api,
    editor(api, refresh),
    transport(refresh, tick, () => music),
  );
  const shell = controls(root, api, host.close, refresh, () => box.open());
  const area = (part) => root.querySelector(`.mo-${part}`);
  const music = soundtrack(area("audio"), api);
  const box = reels(area("reels"), api);
  const panels = [
    shell,
    music,
    box,
    stage(area("screen"), api),
    timeline(area("timeline"), api),
    catalog(area("catalog"), api),
  ];
  function refresh() {
    for (const panel of panels) panel.refresh();
  }
  function tick() {
    for (const panel of panels) panel.tick();
  }
  function suspend() {
    api.pause();
    music.pause();
  }
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) suspend();
  });
  window.addEventListener("pagehide", suspend);
  return (on) => {
    if (!on) {
      api.pause();
      music.suspend();
      box.close();
      shell.close();
    } else refresh();
  };
}

export function motion(root, host) {
  let show;
  return (on) => {
    root.hidden = !on;
    if (on) show ??= studio(root, host);
    show?.(on);
  };
}
