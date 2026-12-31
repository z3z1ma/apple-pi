import { fits, original } from "./plan.js";

// Rank direct human relationships ahead of short-lived workers. Keep seats
// stable through a visit even when agent status or contact frequency changes.
const directory = `WITH recent AS (
 SELECT id FROM messages WHERE sender_id IS NULL AND kind='message' ORDER BY id DESC LIMIT 160
), contacts AS (
 SELECT trajectory_id,count(*) n FROM recent JOIN deliveries ON recent.id=message_id GROUP BY trajectory_id
) SELECT t.id,name,state,held,t.started_by,
 EXISTS(SELECT 1 FROM select_waits w WHERE w.trajectory_id=t.id) waiting,
 (SELECT substr(coalesce(tool,calls),1,60) FROM entry_headers h WHERE h.trajectory_id=t.id ORDER BY seq DESC LIMIT 1) activity
 FROM trajectories t LEFT JOIN contacts ON t.id=trajectory_id
 WHERE retired_at IS NULL AND t.id!='workspace' ORDER BY n DESC,state='running' DESC,created_at DESC,t.id LIMIT 128 OFFSET ?`;
async function readPeople() {
  const list = [];
  for (;;) {
    const rows = await applePi.sql(directory, [list.length]);
    list.push(...rows);
    if (rows.length < 128) break;
  }
  return new Map(
    list.map((row) => {
      const state = row.held ? "held" : row.waiting ? "waiting" : row.state;
      return [row.id, { ...row, state, working: state === "running" }];
    }),
  );
}
function fill(seats, people) {
  const used = new Set();
  const fixed = original.map((_, i) => {
    const id = seats[i];
    if (!people.has(id) || used.has(id)) return null;
    used.add(id);
    return id;
  });
  const fresh = [...people.keys()].filter((id) => !used.has(id));
  return fixed.map((id) => id || fresh.shift());
}
export function roster(update, notice) {
  let people = new Map(),
    seats = [],
    poses = original,
    styles = {},
    revision,
    baseline,
    failed = false;
  function render() {
    update(
      seats.map((id) => people.get(id)),
      poses,
      styles,
    );
  }
  function snapshot() {
    return { seats: [...seats], poses: [...poses], styles: { ...styles } };
  }
  function restore(saved) {
    seats = Array.isArray(saved?.seats) ? saved.seats : [];
    poses = fits(saved?.poses) ? saved.poses : original;
    styles = saved?.styles ?? {};
  }
  async function load() {
    const data = await applePi.app.state.read("floor");
    revision = data.revision;
    restore(data.value);
  }
  async function refresh() {
    try {
      people = await readPeople();
      if (!baseline) seats = fill(seats, people);
      render();
      if (failed) notice("");
      failed = false;
    } catch (err) {
      failed = true;
      notice(`Live activity unavailable · ${err.message}`);
    }
  }
  async function start() {
    if (!window.applePi) return notice("Outside Apple Pi · No live workspace");
    try {
      await load();
    } catch {
      notice("Could not load the shared floor");
    }
    let scheduled = false,
      pending = false;
    function schedule() {
      if (document.hidden) return;
      if (scheduled) {
        pending = true;
        return;
      }
      scheduled = true;
      setTimeout(async () => {
        pending = false;
        await refresh();
        scheduled = false;
        if (pending) schedule();
      }, 3000);
    }
    applePi.onChange(schedule);
    document.addEventListener("visibilitychange", schedule);
    await refresh();
  }
  function seat(id, i) {
    const old = seats.indexOf(id);
    if (old >= 0) seats[old] = seats[i];
    seats[i] = id;
    render();
  }
  function edit() {
    baseline = snapshot();
    poses = [...poses];
  }
  function cancel() {
    if (!baseline) return;
    restore(baseline);
    baseline = null;
    seats = fill(seats, people);
    render();
  }
  function place(i, pose) {
    const next = [...poses];
    next[i] = pose;
    if (!fits(next)) return false;
    poses = next;
    render();
    return true;
  }
  function style(i) {
    const id = seats[i];
    if (!id) return;
    styles = { ...styles, [id]: ((Number(styles[id]) || 0) + 1) % 64 };
    render();
  }
  async function save() {
    if (revision === undefined) {
      notice("Shared floor unavailable");
      return false;
    }
    try {
      revision = await applePi.app.state.set("floor", snapshot(), revision);
      baseline = null;
      return true;
    } catch (err) {
      if (err.status !== 409) {
        notice(`Could not save · ${err.message}`);
        return false;
      }
      await load();
      baseline = null;
      seats = fill(seats, people);
      render();
      notice("A newer floor was saved elsewhere · reloaded");
      return true;
    }
  }
  return {
    start,
    seat,
    save,
    edit,
    cancel,
    place,
    style,
    reset() {
      poses = original;
      render();
    },
    get people() {
      return people;
    },
    get styles() {
      return styles;
    },
    get seats() {
      return seats;
    },
    get poses() {
      return poses;
    },
  };
}
