// Small painted toolbox. Every instance owns its paint servers, including
// when more than one desktop or a second set of tools is on screen.
let serial = 0;
const palette = {
  paper: ["#fff", "#e7f2ff", "#a7bcce"],
  silver: ["#f9fdff", "#bccbd5", "#637988"],
  blue: ["#aaf1ff", "#329efb", "#1058c2"],
  teal: ["#afffd7", "#1bb782", "#046045"],
  plum: ["#e5d6ff", "#a57cea", "#563197"],
  gold: ["#fff2a9", "#ffb242", "#bf580a"],
  ink: ["#9aaebe", "#4f697d", "#1a2c3e"],
};
const sheet = `<path d="M5 2.5H20L25 7.5V28.5H5Z" fill="@paper" stroke="#5b7488"/><path d="M19 3V9H25" fill="#aec7d9" stroke="#94acbf"/><path d="M8 11H22M8 15H22M8 19H22M8 23H21" stroke="#8aa5bb"/>`;
const cells = `<rect x="2.5" y="4.5" width="26" height="23" rx="2" fill="@paper" stroke="#44677d"/><path fill="@teal" stroke="#145b4b" d="M2.5 11.5V6Q2.5 4.5 4.5 4.5H26.5Q28.5 4.5 28.5 6V11.5Z"/><path d="M3 19.5H28M11.5 12V27M20.5 12V27" stroke="#799aac"/><path d="M5 6.3H26" stroke="white" opacity=".65"/>`;
const arrow = `<path d="M3 13L14 3V9C24 9 29 16 29 26C26 19 20 17 14 17V23Z" fill="@ink" stroke="#324654"/><path d="M6 13L12.5 7M15 11Q22 11 25 17" fill="none" stroke="#fff9"/>`;
const down = `<path d="M11.5 2.5H20.5V18H27L16 29L5 18H11.5Z" fill="@blue" stroke="#0d559b"/><path d="M13 5V19.5H9L16 26.5" fill="none" stroke="#fff9" stroke-width="1.5"/><path d="M12 7H20M12 11H20M12 15H20" stroke="#1c6faa"/>`;
const paths = {
  undo: arrow,
  redo: `<g transform="translate(32 0)scale(-1 1)">${arrow}</g>`,
  grid: cells,
  organize: `<rect x="2" y="3.5" width="27" height="24" rx="2" fill="@paper" stroke="#617282"/><path d="M6 8H24M6 13H20M6 18H14M6 23H11" stroke="#248465" stroke-width="2.5"/><path d="M12 13H31L24 21V28L19 30V21Z" fill="@gold" stroke="#8e5d1c"/><path d="M16 15H26M21 20V27" stroke="#fff9" stroke-width="1.6"/>`,
  import: `<ellipse cx="14" cy="23" rx="11" ry="5" fill="#145747"/><path d="M3 7H25V23C25 29 3 29 3 23Z" fill="@teal" stroke="#075f46"/><path fill="none" d="M3 12C3 18 25 18 25 12M3 17C3 23 25 23 25 17" stroke="#085d48"/><path fill="none" d="M3 13C3 19 25 19 25 13M3 18C3 24 25 24 25 18" stroke="#ffffff96"/><ellipse cx="14" cy="7" rx="11" ry="4.4" fill="@teal" stroke="#216151"/><ellipse cx="14" cy="6" rx="9" ry="2.5" fill="#bffbdc"/><path d="M20 13H27V21H31L23.5 30L16 21H20Z" fill="@gold" stroke="#8f4d10"/><path d="M21.5 15V22.5H19.5L23 27" fill="none" stroke="#fff9"/>`,
  text: `${sheet}<rect x="3" y="15" width="27" height="13" rx="2.5" fill="@blue" stroke="#0e548f"/><text x="16.5" y="25" text-anchor="middle" font-family="Arial,sans-serif" font-weight="bold" font-size="10" fill="white">CSV</text>`,
  copy: `<g transform="rotate(-10 14 16)translate(0 1)scale(.91)">${sheet}</g><g transform="translate(7 4)rotate(8 14 16)scale(.88)">${sheet}<path d="M8 11H22M8 15H22" stroke="#248dd9" stroke-width="2"/></g>`,
  paste: `<rect x="3" y="4" width="22" height="25" rx="2" fill="@gold" stroke="#87512a"/><rect x="6" y="7" width="16" height="19" fill="@paper"/><path d="M8 10V4H11C11 -1 17 -1 17 4H20V10Z" fill="@silver" stroke="#5e6b74"/><g transform="translate(10 11)scale(.7)">${cells}</g>`,
  down,
  right: `<g transform="rotate(-90 16 16)">${down}</g>`,
  sum: `<path d="M26 3V10H23L21 7H12L21 16L11 25H22L24 21H27L26 29H5V25L15 16L5 7V3Z" fill="@teal" stroke="#164d42" stroke-width="1.4"/><path d="M7 4.5H24.5M7 26L17 16" stroke="#ffffffa0"/>`,
  charts: `<path d="M2 28.5H31" stroke="#436075" stroke-width="2"/><rect x="3" y="14" width="7" height="13" rx="1" fill="@gold" stroke="#9f5e11"/><rect x="12" y="3" width="7" height="24" rx="1" fill="@teal" stroke="#186c58"/><rect x="21" y="9" width="7" height="18" rx="1" fill="@blue" stroke="#0c5094"/><path d="M5 16V26M14 5V26M23 11V26" stroke="#fff9" stroke-width="1.7"/>`,
  review: `<path d="M5 23Q1 20 1 14C1 -1 30 -2 30 14Q30 25 15 25L5 30L8 23Z" fill="@blue" stroke="#105899"/><ellipse cx="15.5" cy="9.5" rx="11.5" ry="5.5" fill="#fffa"/><path d="M8 13H23M8 17H19" stroke="#225789" stroke-width="2"/><circle cx="23.5" cy="20.5" r="6" fill="@paper" stroke="#2e4357" stroke-width="2"/><path d="M27.5 25L31 29" stroke="#25435c" stroke-width="3.5"/>`,
  more: `<rect x="2" y="6" width="28" height="21" rx="6" fill="@ink" stroke="#293f53"/><path d="M7 8H25" stroke="#fff7"/><path d="M9 17h.1M16 17h.1M23 17h.1" stroke="white" stroke-width="4"/>`,
  help: `<circle cx="16" cy="16" r="13" fill="@blue" stroke="#12598b"/><ellipse cx="16" cy="9" rx="9" ry="4.5" fill="#ffffff51"/><path d="M11 12C11 5 22 5 21 12C21 16 16 15 16 19M16 23V23.3" fill="none" stroke="white" stroke-width="3.5"/>`,
  lock: `<rect x="8" y="3" width="16" height="23" rx="8" stroke="#536578" stroke-width="3" fill="none"/><rect x="5" y="13" width="22" height="16" rx="3" fill="@gold" stroke="#8e6026"/><path d="M16 19V23" stroke="#64451e" stroke-width="3"/>`,
};
export function mark(id) {
  const ink = paths[id],
    prefix = `tbt-${++serial}-`;
  const defs = [];
  for (const [key, [hi, mid, low]] of Object.entries(palette)) {
    if (ink.includes("@" + key))
      defs.push(
        `<linearGradient id="${prefix}${key}" x2="0%" y2="100%"><stop stop-color="${hi}"/><stop offset=".49" stop-color="${mid}"/><stop offset="1" stop-color="${low}"/></linearGradient>`,
      );
  }
  const holder = document.createElement("span");
  holder.innerHTML = `<svg viewBox="0 0 32 32" width="32" height="32" aria-hidden="true" stroke-linecap="round" stroke-linejoin="round"><defs>${defs.join("")}</defs>${ink.replaceAll(/@(\w+)/g, `url(#${prefix}$1)`)}</svg>`;
  return holder.firstChild;
}
