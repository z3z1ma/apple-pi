const key = "dominion/campaign";

// App state keeps every revision in workspace history. Compress before crossing
// the bridge, and keep the host's compare-and-set guard even on the first save.
async function workspace(state) {
  let { value, revision } = await state.read(key);
  if (revision !== null && !Number.isSafeInteger(revision)) throw new Error("Missing save revision");
  let text = null;
  if (revision !== null || value !== undefined) {
    const bytes = Uint8Array.fromBase64(value);
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    text = await new Response(stream).text();
  }
  return {
    text,
    saved: "Saved in workspace",
    async write(next) {
      const stream = new Blob([next]).stream().pipeThrough(new CompressionStream("gzip"));
      const data = new Uint8Array(await new Response(stream).arrayBuffer()).toBase64();
      revision = await state.set(key, data, revision);
    },
  };
}

function offline() {
  let text = localStorage.getItem(key);
  return {
    text,
    saved: "Saved on this device",
    write(next) {
      // The check and set must run under one origin-wide lock across tabs.
      return navigator.locks.request(key, () => {
        if (localStorage.getItem(key) !== text) throw Object.assign(new Error("Stale save"), { status: 409 });
        localStorage.setItem(key, next);
        text = next;
      });
    },
  };
}

function validate(game) {
  if (
    game.version !== 1 ||
    !Array.isArray(game.shots) ||
    !Number.isFinite(game.time) ||
    !Array.isArray(game.entities) ||
    !Array.isArray(game.islands) ||
    !game.islands.length ||
    !Array.isArray(game.tech)
  )
    throw new Error("Invalid campaign");
}

function read(text) {
  if (text === null) return { game: null, prefs: {} };
  const { game, muted, night } = JSON.parse(text);
  validate(game);
  return { game, prefs: { muted, night } };
}

function writer(api, store) {
  let previous = store.text;
  let blocked = false;
  let pending;
  let running = Promise.resolve();

  async function flush() {
    if (!pending || blocked) return;
    const next = pending;
    pending = null;
    try {
      if (next !== previous) await store.write(next);
      previous = next;
      api.saveStatus = store.saved;
    } catch (error) {
      blocked = error?.status === 409;
      api.saveStatus = blocked ? "Save changed elsewhere · reopen" : "Not saved · will retry";
    }
  }

  return function save() {
    if (blocked || !api.game) return;
    try {
      const { game, muted, night } = api;
      validate(game);
      pending = JSON.stringify({ game, muted, night });
    } catch {
      api.saveStatus = "Cannot save campaign";
      return;
    }
    running = running.then(flush);
    return running;
  };
}

export async function saves(api) {
  try {
    const store = globalThis.applePi ? await workspace(applePi.app.state) : offline();
    const { game, prefs } = read(store.text);
    api.saveStatus = game ? store.saved : "New campaign";
    return { save: writer(api, store), load: () => game, prefs: () => prefs };
  } catch {
    // Never replace an unreadable slot with the fresh game shown in its place.
    api.saveStatus = "Could not load · saving off";
    return { save: () => {}, load: () => null, prefs: () => ({}) };
  }
}
