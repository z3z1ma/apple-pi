import { $ } from "./controls.js";

// The local preview only becomes the shared floor on Save, with a revision guard.
export function editor(model, world, nav, search, notice) {
  const panel = $("layout");
  let index = 0,
    drag,
    saving = false;
  function select(i) {
    index = i;
    const person = model.people.get(model.seats[i]);
    $("who").textContent = person?.name ?? `Desk ${i + 1}`;
    $("style").disabled = !person;
    for (const [n, b] of [...$("labels").children].entries()) b.classList.toggle("chosen", n === i + 1);
  }
  function enter() {
    if (!world.desks.length) return;
    $("mix").hidden = true;
    panel.hidden = false;
    $("bar").hidden = true;
    nav.plan();
    model.edit();
    select(0);
    notice("Drag a desk to move it · Save changes the shared floor");
  }
  function leave() {
    drag = null;
    panel.hidden = true;
    $("bar").hidden = false;
    nav.home();
    $("walk").setAttribute("aria-pressed", "false");
    for (const b of $("labels").children) b.classList.remove("chosen");
  }
  function cancel() {
    if (saving || panel.hidden) return;
    notice("");
    model.cancel();
    leave();
  }
  async function save() {
    if (saving) return;
    saving = true;
    panel.inert = true;
    notice("");
    try {
      if (await model.save()) leave();
    } catch (err) {
      notice(err.message);
    } finally {
      saving = false;
      panel.inert = false;
    }
  }
  function begin(x, y) {
    if (panel.hidden || saving) return false;
    const i = world.pick(x, y)?.point.index;
    if (!(i >= 0)) return false;
    select(i);
    drag = { at: world.tabletop(x, y), pose: model.poses[i] };
    return true;
  }
  function move(x, y) {
    if (!drag) return false;
    const to = world.tabletop(x, y);
    if (!to || !drag.at) return true;
    const [a, b, yaw] = drag.pose;
    const d = to.sub(drag.at);
    const snap = (n) => Math.round(n * 20) / 20;
    const valid = model.place(index, [snap(a + d.x), snap(b + d.z), yaw]);
    notice(valid ? "" : "Leave room for the desk and chair");
    return true;
  }
  $("turn").onclick = () => {
    const [x, z, yaw] = model.poses[index];
    const valid = model.place(index, [x, z, ((Math.round(yaw / (Math.PI / 4)) + 1) * Math.PI) / 4]);
    notice(valid ? "" : "Move the desk into open space to rotate");
  };
  $("assign").onclick = () =>
    search((id) => {
      model.seat(id, index);
      select(index);
    });
  $("style").onclick = () => model.style(index);
  $("reset").onclick = () => {
    model.reset();
    notice("Original positions · save to keep");
  };
  $("apply").onclick = save;
  $("revert").onclick = cancel;
  $("arrange").onclick = enter;
  return {
    begin,
    move,
    end() {
      drag = null;
    },
    cancel,
    select,
    get active() {
      return !panel.hidden;
    },
  };
}
