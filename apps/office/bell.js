import { walk } from "./bell-walk.js";
import { music } from "./bell-music.js";
import { bellStudio } from "./bell-studio.js";

// Edits and undo history belong to the instrument, not to one visit.
// Only walking and its page-level controls are rebuilt on each arrival.
export function bell(root, api) {
  const workshop = document.createElement("div");
  root.append(workshop);
  const engine = music({ notice: api.notice });
  let studio,
    walker,
    composing = false;
  function close() {
    if (!composing) return;
    composing = false;
    studio.close();
    walker?.release();
  }
  function compose() {
    if (!walker || composing) return;
    walker.release();
    studio ??= bellStudio(workshop, { engine, close, notice: api.notice });
    composing = true;
    studio.open();
  }
  function show(on) {
    close();
    walker?.destroy();
    root.hidden = !on;
    walker = on ? walk(root, { ...api, engine, compose }) : null;
    if (!on) engine.suspend();
  }
  show.tick = (time, dt) => {
    if (composing) studio.tick();
    return walker.tick(time, dt, composing, composing && studio.performing());
  };
  show.music = () => (walker ? engine.frame() : null);
  return show;
}
