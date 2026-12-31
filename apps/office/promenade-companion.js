import "./promenade-companion.css";
import { harborGate } from "./littoral.js";
import { mountainBounds } from "./highland.js";
import { appearance } from "./avatar.js";
import { button, el } from "./panes.js";
import { place, locate, absolute } from "./places.js";
import { miniature, ornament } from "./directory-art.js";
import { carnet, stamp } from "./companion-art.js";
import { companionTrail } from "./companion-data.js";

const $ = (id) => document.getElementById(id);
const line = (cls, text) => el("div", cls, text);
const distance = (a, b) => Math.hypot(b.x - a.x, b.z - a.z);
const entrance = (stop) => absolute(place(stop.place), 0, 5.4);
const count = (trip) => `${trip.found.size} / ${trip.stops.length}`;
// The map uses a direct bearing in town. A companion should lead through
// doors instead. Keep a path while its next corner is still in sight. Long
// excursions use the map's switchback and waterfront guidance unchanged.
function directions(roads) {
  let destination, path, origin, prior;
  function visible(p, node) {
    const q = roads.move(p.x, p.z, node.x - p.x, node.z - p.z);
    return distance(q, node) < 0.001;
  }
  function recalculate(p, stop) {
    if (destination !== stop) return true;
    const drift = distance(p, origin);
    return drift > 3 || (drift > 0.14 && !visible(p, path[0]));
  }
  function route(p, stop) {
    // Round a bend just over half a stride early: a running visitor can
    // overshoot it in a single frame, a slow walker still needs the corner.
    const turn = prior ? Math.max(0.18, Math.min(0.34, distance(p, prior) * 0.61)) : 0.18;
    prior = { x: p.x, z: p.z };
    const door = entrance(stop);
    if (p.z < mountainBounds.south || p.z > harborGate.z) return roads.waypoint(p, door);
    if (recalculate(p, stop)) {
      path = roads.path(p, door);
      if (!path.length) path = [door];
      origin = { x: p.x, z: p.z };
      destination = stop;
    }
    while (path.length > 1 && (distance(p, path[0]) < turn || visible(p, path[1]))) path.shift();
    const point = path[0];
    let length = distance(p, point);
    for (let i = 1; i < path.length; i++) length += distance(path[i - 1], path[i]);
    return { dx: point.x - p.x, dz: point.z - p.z, distance: length };
  }
  return route;
}
function nearest(trip, player) {
  let best = Infinity,
    next;
  for (const stop of trip.stops) {
    if (trip.found.has(stop)) continue;
    const gap = distance(player, entrance(stop));
    if (gap < best) {
      next = stop;
      best = gap;
    }
  }
  return next;
}
function headline(trip) {
  if (trip.arrival) return `Read · ${trip.arrival.name}`;
  if (trip.next) return trip.next.name;
  if (trip.stops.length) return `Read all · ${count(trip)}`;
  if (trip.loading) return "Finding work…";
  return trip.failed ? "Trail unavailable" : "Free walk";
}
function ticket(open, end) {
  const root = line("cw-ticket"),
    read = button("", open, "cw-open"),
    disc = line("cw-disc"),
    name = line("cw-name"),
    head = line("cw-head"),
    cue = el("span", "cw-cue", "Book ↗"),
    status = line("cw-status"),
    bearing = el("span", "cw-bearing"),
    meter = el("span", "cw-meter"),
    leg = line("cw-leg"),
    stop = button("Stop", end, "cw-stop"),
    clipping = button(
      "",
      () => {
        // The opened clipping folds away. Escape must return to a visible control.
        read.focus({ preventScroll: true });
        open();
      },
      "cw-clipping",
    );
  root.onkeydown = (event) => {
    if (event.key === " ") event.stopPropagation();
  };
  clipping.hidden = true;
  status.role = "status";
  stop.title = "End walk";
  read.setAttribute("aria-haspopup", "dialog");
  bearing.setAttribute("aria-hidden", "true");
  leg.append(bearing, status, meter);
  head.append(name, cue);
  read.append(disc, head, leg);
  root.append(read, stop, clipping);
  root.hidden = true;
  $("floor").append(root);
  function paint(trip) {
    const { person, arrival, next } = trip;
    const subject = headline(trip);
    disc.replaceChildren(stamp((arrival ?? next)?.place ?? null, 42));
    name.textContent = person.name;
    status.textContent = subject;
    read.title = `Walk with ${person.name} · ${subject} · Open travel book`;
    read.setAttribute("aria-label", read.title);
    clipping.hidden = !arrival;
    clipping.replaceChildren();
    if (arrival) {
      clipping.append(
        el("span", "cw-kicker", `${arrival.kind}   ·   ${count(trip)}`),
        el("strong", "", arrival.title),
        el("span", "cw-read", "Read page ↗"),
      );
    }
    aim();
  }
  function aim(point, yaw) {
    bearing.hidden = meter.hidden = !point;
    if (!point) return;
    const angle = Math.atan2(point.dx, -point.dz) + yaw;
    const degrees = Math.round((angle * 180) / Math.PI);
    const length = `${Math.max(1, Math.round(point.distance))} m`;
    if (meter.textContent !== length) meter.textContent = length;
    bearing.style.transform = `rotate(${degrees}deg)`;
  }
  function clear() {
    root.hidden = true;
    name.textContent = status.textContent = read.title = "";
    read.removeAttribute("aria-label");
    clipping.replaceChildren();
    clipping.hidden = true;
  }
  return { root, paint, aim, clear };
}
function preview(trip, stop) {
  if (stop) return [stop.name, `Walk inside to find a page of published work.`, stop.kind];
  if (trip.loading) return ["Gathering pages…", "You can start walking while the book fills."];
  const why = trip.failed ? "Published work is unavailable right now." : "No recent publications found for this walk.";
  return ["A walk of your own", `${why} Explore together without a route.`];
}
function unopened(trip, stop) {
  const page = line("cw-invitation"),
    [title, note, kind] = preview(trip, stop);
  page.append(
    stamp(stop?.place ?? null, 110),
    line("cw-kicker", kind ?? "Open itinerary"),
    el("h3", "", title),
    line("cw-note", note),
    ornament(178, 30),
  );
  return page;
}
function tab(stop, found, open) {
  const node = button("", open, "cw-tab");
  const text = found ? "Read" : "Preview";
  node.title = `${text} · ${stop.name}`;
  node.setAttribute("aria-label", node.title);
  node.classList.toggle("cw-found", found);
  node.append(stamp(stop.place, 38), el("span", "", stop.name));
  return node;
}
function travelBook(actions) {
  const dialog = el("dialog", "cw-book"),
    heading = line("cw-heading"),
    title = line("cw-heading-copy"),
    tabs = line("cw-tabs"),
    page = line("cw-page"),
    foot = line("cw-foot"),
    end = button("End walk", actions.end, "cw-end"),
    close = button("×", () => dialog.close(), "cw-close");
  close.setAttribute("aria-label", "Close travel book");
  close.autofocus = true;
  dialog.setAttribute("aria-label", "Travel book");
  dialog.append(heading, tabs, page, foot);
  document.body.append(dialog);
  function controls(trip, stop) {
    foot.replaceChildren(end);
    if (stop && !trip.found.has(stop)) {
      foot.append(
        button("Jump there", () => actions.go(stop, true)),
        button("Guide me", () => actions.go(stop), "cw-primary"),
      );
      return;
    }
    if (trip.failed) foot.append(button("Retry", actions.retry));
    if (trip.next) foot.append(button(`Next · ${trip.next.name}`, () => actions.go(trip.next), "cw-primary"));
    else foot.append(button("Keep walking", () => dialog.close(), "cw-primary"));
  }
  function show(trip) {
    title.title = `Walk with ${trip.person.name}`;
    title.replaceChildren(el("h2", "", title.title), line("cw-local", "Local character · No agent contact"));
    heading.replaceChildren(miniature(trip.person, 46), title, close);
    const leaves = carnet(trip.person);
    function select(stop) {
      for (const [i, node] of [...tabs.children].entries())
        node.setAttribute("aria-pressed", String(trip.stops[i] === stop));
      if (trip.found.has(stop)) {
        page.replaceChildren(leaves.element);
        leaves.reveal(stop);
      } else page.replaceChildren(unopened(trip, stop));
      controls(trip, stop);
    }
    tabs.hidden = !trip.stops.length;
    tabs.replaceChildren(...trip.stops.map((s) => tab(s, trip.found.has(s), () => select(s))));
    select(trip.arrival ?? trip.next ?? trip.last);
    if (!dialog.open) dialog.showModal();
  }
  function clear() {
    dialog.close();
    title.replaceChildren();
    title.title = "";
    page.replaceChildren();
    heading.replaceChildren();
    tabs.replaceChildren();
    foot.replaceChildren();
  }
  return { dialog, show, clear };
}
function survey(trip, player) {
  const hall = locate(player).id;
  if (trip.hall === hall) return false;
  trip.hall = hall;
  trip.arrival = null;
  const stop = trip.stops.find((s) => s.place === hall);
  if (stop && !trip.found.has(stop)) {
    trip.found.add(stop);
    trip.arrival = trip.last = stop;
    if (trip.next === stop) trip.next = nearest(trip, player);
  }
  return true;
}
export function companionWalk({ nav, canvas, getPeople, getStyle, notice, roads, returnToWalk, jump }) {
  const hud = ticket(open, end),
    book = travelBook({ go, end, retry: () => load(trip) });
  let trip,
    restore = false;
  $("walk").addEventListener("click", () => {
    restore = false;
  });
  function open() {
    nav.resetInput();
    trip.person.style = getStyle(trip.person.id);
    book.show(trip);
    if (trip.arrival) {
      trip.arrival = null;
      hud.paint(trip);
    }
  }
  function go(stop, instant = false) {
    trip.next = stop;
    trip.arrival = null;
    book.dialog.close();
    $("goal").click();
    hud.paint(trip);
    canvas.focus();
    if (instant) jump(stop.place);
  }
  function end() {
    trip = null;
    hud.clear();
    book.clear();
    if (restore && !nav.onFoot) $("walk").click();
    restore = false;
    canvas.focus();
  }
  // The result belongs to this walk, not the person. Starting a second walk
  // with the same person must not revive pages from a cancelled request.
  async function load(session) {
    session.failed = false;
    session.loading = true;
    hud.paint(session);
    if (book.dialog.open) book.show(session);
    let stops;
    try {
      stops = await companionTrail(session.person.id);
    } catch {
      session.failed = true;
      stops = [];
    }
    if (session !== trip) return;
    session.loading = false;
    session.stops = stops;
    session.next = nearest(session, nav.player);
    session.hall = null;
    hud.paint(session);
    if (book.dialog.open) book.show(session);
  }
  function start(id) {
    const person = getPeople().get(id);
    if (!person) return notice("Not in the active directory");
    returnToWalk();
    nav.release();
    nav.resetInput();
    $("floor").classList.remove("clear");
    $("goal").click();
    $("learn").hidden = $("mix").hidden = true;
    if (nav.onFoot) {
      $("walk").click();
      restore = true;
    }
    canvas.focus();
    if (trip?.person.id === id) return open();
    book.clear();
    trip = {
      person: { id, name: person.name, style: getStyle(id) },
      stops: [],
      found: new Set(),
      route: directions(roads),
    };
    hud.root.hidden = false;
    notice("Local character only · No agent contact");
    void load(trip);
  }
  function guide(player) {
    if (!trip.next || trip.arrival || !$("goal").hidden) {
      hud.aim();
      return null;
    }
    const point = trip.route(player, trip.next);
    hud.aim(point, player.yaw);
    return { x: player.x + point.dx, z: player.z + point.dz, name: trip.next.name };
  }
  function pausedByPanel() {
    return hud.root.hidden || nav.strolling || !!document.querySelector("dialog[open]");
  }
  function tick({ mode, editing }) {
    if (!trip) return null;
    const { id } = trip.person;
    if (!getPeople().has(id)) {
      end();
      notice("Walk ended · No longer in the register");
      return null;
    }
    if (nav.onFoot) restore = false;
    const { player } = nav;
    hud.root.hidden = !!mode || editing;
    const paused = pausedByPanel();
    if (!paused && survey(trip, player)) hud.paint(trip);
    const target = paused ? null : guide(player);
    return { id, seed: appearance(id, getStyle(id)), target, paused: paused || player.seated };
  }
  return { start, tick };
}
