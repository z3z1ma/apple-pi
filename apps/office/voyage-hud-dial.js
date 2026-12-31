import { berth, islands, banks, bounds } from "./voyage-plan.js";

export const marks = [
  { ...berth, id: "berth", r: 14, name: "Harbor" },
  ...islands,
  ...banks.map((point, i) => ({
    ...point,
    id: `bank-${i}`,
    r: 12,
    name: `Whale bank ${i + 1}`,
    bank: true,
    calf: i === 0,
  })),
];
export function findMark(target) {
  return marks.find((p) => p.x === target.x && p.z === target.z);
}

const points = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const degrees = (rad) => (rad * 180) / Math.PI;
const bearing = (yaw) => ((Math.round(-degrees(yaw)) % 360) + 360) % 360;
const cardinal = (yaw) => points[Math.round(bearing(yaw) / 45) % 8];
const knots = (speed) => (speed * 3600) / 1852;
const graduations = Array.from(
  { length: 72 },
  (_, i) =>
    `<path transform="rotate(${i * 5})" d="M0 -49v${i % 3 ? 2 : 5}" stroke="${i % 3 ? "#95ada5" : "#f3dfa6"}"/>`,
).join("");
// Bow up. The vane points in from the windward edge of the card;
// its red sector marks headings that would put us in irons.
export const dial = `<svg class="vp-dial" viewBox="-55 -55 110 110" aria-hidden="true">
  <circle r="51" fill="#082630" stroke="#69411e"/>
  <circle r="44" fill="#123e45"/>
  <g class="vp-rose">${graduations}</g>
  <circle r="29" fill="none" stroke="#71928b" stroke-width=".6"/>
  <path d="M-29 0h58M0 -29v58" stroke="#86b7ab" opacity=".4" stroke-width=".7"/>
  <g class="vp-vane">
    <path d="M-16.6 -23.75A29 29 0 0 1 16.6 -23.75L8.6 -12.3A15 15 0 0 0 -8.6 -12.3Z" fill="#bb4c39" opacity=".65"/>
    <path d="M-17.2 -24.6A30 30 0 0 1 17.2 -24.6" fill="none" stroke="#ff9878" stroke-width="1.7"/>
    <path d="M-3 -31H3V-26H8L0 -17L-8 -26H-3Z" fill="#7cffe5" stroke="#052730" stroke-width="1.3"/>
  </g>
  <g text-anchor="middle" fill="#fff1cc" font-size="11" font-weight="750">${["N", "E", "S", "W"].map((label) => `<text y="4">${label}</text>`).join("")}</g>
  <path d="M0 -54l4 6h-8Z" fill="#ffe2a4"/>
  <path d="M0 -15Q-11 -4 -5 12H5Q11 -4 0 -15Z" fill="#c74b31" stroke="#ffe8b5" stroke-width="1.8"/>
  <path d="M0 -8V7" stroke="#ffcd78"/>
  <path class="vp-boom" d="M0 -3V10" stroke="white" stroke-width="2.2" stroke-linecap="round"/>
  <circle cy="-3" r="2" fill="#ffe2a4"/>
  <path class="vp-waypoint" d="M0 -55L5 -48L0 -43L-5 -48Z" fill="#ffb342" stroke="#412816" stroke-width="1.5"/>
</svg>`;
function compass(q) {
  const rose = q("rose"),
    vane = q("vane"),
    boom = q("boom"),
    waypoint = q("waypoint"),
    labels = q("dial").querySelectorAll("text");
  return (boat) => {
    const { yaw, wind, sail, route } = boat;
    rose.setAttribute("transform", `rotate(${degrees(yaw)})`);
    labels.forEach((text, i) => {
      const a = yaw + (i * Math.PI) / 2;
      text.setAttribute("transform", `translate(${38 * Math.sin(a)} ${-38 * Math.cos(a)})`);
    });
    vane.setAttribute("transform", `rotate(${degrees(yaw - wind)})`);
    boom.setAttribute("transform", `rotate(${-degrees(sail)} 0 -3)`);
    const next = boat.auto && route[0];
    waypoint.style.display = next ? "" : "none";
    if (next)
      waypoint.setAttribute("transform", `rotate(${degrees(yaw + Math.atan2(next.x - boat.x, boat.z - next.z))})`);
  };
}
function destination({ target }) {
  return target ? (findMark(target)?.name ?? "Waypoint") : "Open water";
}
function range(boat) {
  let from = boat,
    m = 0;
  for (const point of boat.route) {
    m += Math.hypot(point.x - from.x, point.z - from.z);
    from = point;
  }
  return `${Math.round(m)} m`;
}
// Warn on the outward leg, not as the player leaves the quay or turns back.
function leavingChart(boat) {
  const reach = Math.max(8, 2 * boat.speed);
  const x = boat.x - reach * Math.sin(boat.yaw),
    z = boat.z - reach * Math.cos(boat.yaw);
  return x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ;
}
function guidance(boat, brake) {
  if (boat.arrived) return `Arrived · ${destination(boat)} · Steer to sail`;
  if (brake) return "Heaving to · Release to sail";
  if (boat.auto) return `Pilot · ${destination(boat)}`;
  if (leavingChart(boat)) return "Edge of chart · Turn back";
  if (boat.contact) return "Shallows · Turn clear";
  if (boat.adrift) return `Headwind · Turn ${Math.sin(boat.yaw - boat.wind) > 0 ? "left" : "right"} to catch it`;
  return "";
}
function text(el, value) {
  if (el.textContent !== value) el.textContent = value;
}
function sail(q) {
  const trim = q("trim"),
    optimal = q("optimal"),
    reading = q("reading"),
    cue = q("cue");
  return (boat) => {
    const delta = boat.optimal - boat.trim,
      set = Math.abs(delta) < 0.075;
    const amount = Math.round(boat.trim * 100);
    trim.style.left = `${amount}%`;
    optimal.style.left = `${Math.round(boat.optimal * 100)}%`;
    text(reading, `Sail ${amount}%`);
    text(cue, boat.adrift ? "Luffing" : set ? "On trim" : delta < 0 ? "Pull in" : "Ease out");
  };
}
// Never throttle input feedback or pilot state with the instrument readings.
function indicators(q) {
  const pilot = q("pilot"),
    view = q("view"),
    label = q("view span"),
    left = q("port"),
    right = q("starboard"),
    tighten = q("in"),
    ease = q("out"),
    stop = q("stop");
  return (auto, name, { steer, trim, brake }) => {
    if (label.textContent !== name) {
      label.textContent = name;
      view.title = `${name} · Change view · V`;
      view.setAttribute("aria-label", view.title);
    }
    if (pilot.getAttribute("aria-pressed") !== String(auto)) {
      pilot.setAttribute("aria-pressed", String(auto));
      pilot.title = auto ? "Disengage pilot" : "Engage pilot to a nearby island";
    }
    left.classList.toggle("vp-active", steer < 0);
    right.classList.toggle("vp-active", steer > 0);
    tighten.classList.toggle("vp-active", trim < 0);
    ease.classList.toggle("vp-active", trim > 0);
    stop.classList.toggle("vp-active", brake);
  };
}
export function gauges(q) {
  const rotate = compass(q),
    sheet = sail(q),
    speed = q("speed"),
    heading = q("heading"),
    wind = q("wind"),
    status = q("status"),
    distance = q("distance"),
    buttons = indicators(q);
  let prev = -Infinity;
  return ({ voyage: boat, time, view, controls }) => {
    buttons(boat.auto, view, controls);
    if (time >= prev && time - prev < 1 / 20) return;
    prev = time;
    rotate(boat);
    sheet(boat);
    text(speed, `${knots(boat.speed).toFixed(1)} kn`);
    text(heading, `${String(bearing(boat.yaw)).padStart(3, "0")}° ${cardinal(boat.yaw)}`);
    text(wind, `Wind ${cardinal(boat.wind)} · ${Math.round(knots(boat.windSpeed))} kn`);
    text(status, guidance(boat, controls.brake));
    text(distance, boat.auto ? ` · ${range(boat)}` : "");
  };
}
export { knots, cardinal, bearing, range };
