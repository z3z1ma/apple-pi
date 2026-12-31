import { opening } from "./motion-cast.js";
import { history, pose } from "./motion-model.js";

export function blank() {
  return { title: "Untitled", duration: 10, bg: "paper", objects: [], music: null };
}

function patched(layer, changes, t) {
  const { text = layer.text, color = layer.color, ...transform } = changes;
  const copy = { ...layer, text, color };
  // An empty patch is the timeline's explicit “pin this pose”. Changing
  // the lettering or ink, on the other hand, applies for the entire film.
  if (Object.keys(changes).length && !Object.keys(transform).length) return copy;
  const key = { ...pose(layer, t), ...transform, t };
  return { ...copy, keys: [...layer.keys.filter((k) => k.t !== t), key] };
}

export function editor(api, refresh) {
  const log = history(opening());
  const { movie } = log;
  let focus = null,
    serial = 0;
  const selected = () => movie().objects.find((o) => o.id === focus) ?? null;
  function select(id) {
    api.pause();
    focus = id;
    refresh();
  }
  function edit(next, gesture, id = focus) {
    api.pause();
    try {
      log.edit(next, gesture);
    } catch (error) {
      api.notice(error.message);
      refresh();
      return false;
    }
    focus = id;
    if (!selected()) focus = null;
    refresh();
    return true;
  }
  function load(next) {
    api.seek(0);
    edit(next, undefined, null);
  }
  function step(change) {
    api.pause();
    change();
    if (!selected()) focus = null;
    refresh();
  }
  function patch(changes, gesture) {
    api.pause();
    const objects = movie().objects.map((o) => (o.id === focus ? patched(o, changes, api.time()) : o));
    return edit({ ...movie(), objects }, gesture);
  }
  function append(layer) {
    let id;
    do id = `cut-${++serial}`;
    while (movie().objects.some((o) => o.id === id));
    const objects = [...movie().objects, { ...layer, id }];
    return edit({ ...movie(), objects }, undefined, id);
  }
  function add(asset) {
    api.pause();
    const key = { t: api.time(), x: 480, y: 270, r: 0, s: 1, opacity: 1, ease: "smooth" };
    const ok = append({ asset, keys: [key], text: asset === "text" ? "Title" : "" });
    if (ok && asset !== "text") api.catalog(false);
    return ok;
  }
  function duplicate() {
    const layer = selected();
    if (!layer) return;
    const keys = layer.keys.map((k) => ({ ...k, x: Math.min(2880, k.x + 28), y: Math.min(1620, k.y + 20) }));
    append({ ...layer, keys });
  }
  function move(delta) {
    const objects = movie().objects.slice();
    const i = objects.indexOf(selected());
    if (i < 0 || !objects[i + delta]) return;
    objects.splice(i + delta, 0, ...objects.splice(i, 1));
    edit({ ...movie(), objects });
  }
  function remove() {
    edit({ ...movie(), objects: movie().objects.filter((o) => o.id !== focus) }, undefined, null);
  }
  return {
    movie,
    select,
    selected,
    edit,
    load,
    patch,
    add,
    duplicate,
    move,
    remove,
    canUndo: log.canUndo,
    canRedo: log.canRedo,
    undo: () => step(log.undo),
    redo: () => step(log.redo),
  };
}
