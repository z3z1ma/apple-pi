export { threadsGuide } from "./threads-art-guide.js";

const record = "M5 3H15L19 7V21H5ZM14 3V8H19M9 12H15M9 16H13";
const decision = "M3 5H21V19H3ZM7 12L10.5 15.5L17 9";
const note = "M3 3H21V14L14 21H3ZM14 21V14H21M7 8H16M7 12H10";
const idea = "M9 17C9 13 5.5 13 5.5 8.5A6.5 6.5 0 0 1 18.5 8.5C18.5 13 15 13 15 17ZM10 21H14M12 17V11L14 9M12 11L10 9";
const reply = "M10 5L3 12L10 19M4 12H16Q21 12 21 7V4";
const link = "M10 8L13 5A4.25 4.25 0 0 1 19 11L16 14M8 10L5 13A4.25 4.25 0 0 0 11 19L14 16M8.5 15.5L15.5 8.5";
const thread = "M3 16A3 3 0 1 0 9 16A3 3 0 1 0 3 16ZM15 6A3 3 0 1 0 21 6A3 3 0 1 0 15 6ZM8 14L16 8";
const pin = "M9 7L17 15M13 3L21 11M14 4L9 7L5 8L16 19L17 15L20 10M3 21L10 14";
const marks = new Map(
  Object.entries({
    record,
    file: record,
    decision,
    decisions: decision,
    note,
    observations: note,
    idea,
    ideas: idea,
    return: reply,
    work: reply,
    reference: link,
    link,
    threads: thread,
    citation: thread,
    private: "M7 10V7A5 5 0 0 1 17 7V10M4.5 10H19.5V21H4.5ZM12 14V17",
    backlink: "M9 4L3 10L9 16M4 10H15A5 5 0 0 1 15 20H12",
    ledger: "M5 3H21V21H5ZM3 8H7M3 16H7M11 8H17M11 12H17M11 16H15",
    wall: "M2 4H10V11H2ZM14 13H22V20H14ZM6 15V17H14M10 7H18V9",
    chat: "M7 18L3 21L4 15C0 10 4 3 12 3C24 3 25 18 12 18ZM8 10.5H8.2M12 10.5H12.2M16 10.5H16.2",
    pin,
    unpin: "M3 3L21 21M13 3L21 11M14 4L12 6M20 10L18 13M7 8H5L16 19V17M3 21L10 14",
    fit: "M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15",
    plus: "M4 12H20M12 4V20",
    minus: "M4 12H20",
    search: "M3 10A7 7 0 1 0 17 10A7 7 0 1 0 3 10ZM15 15L21 21",
    close: "M5 5L19 19M5 19L19 5",
    case: "M3 7H21V20H3ZM8 7V4H16V7M3 12Q12 15 21 12M12 12V15",
    back: "M14 5L7 12L14 19",
    forward: "M10 5L17 12L10 19",
    pull: "M3 12H21M16 7L21 12L16 17M8 7L3 12L8 17",
    reader: "M3 5Q8 3 12 6Q16 3 21 5V19Q16 17 12 20Q8 17 3 19ZM12 6V20",
    revision: "M3 5V11H9M3 11A9 9 0 1 1 5 18M12 7V12L15 14",
    state: "M3 7L12 3L21 7L12 11ZM3 12L12 16L21 12M3 17L12 21L21 17",
    task: "M8 5H5V21H19V5H16M8 3H16V7H8ZM8.5 14L11 16.5L16 11",
    inbox: "M2 13L6 5H18L22 13V20H2ZM2 13H8L10 16H14L16 13H22",
    entry: "M3 4H21V20H3ZM7 9L10 12L7 15M13 15H17",
  }),
);
export function threadsMark(kind, size = 20) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const path = document.createElementNS(svg.namespaceURI, "path");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "th-mark");
  path.setAttribute("d", marks.get(kind) ?? record);
  path.setAttribute("stroke", "currentColor");
  path.setAttribute("fill", "none");
  path.setAttribute("stroke-width", "1.9");
  path.setAttribute("stroke-linecap", "round");
  path.setAttribute("stroke-linejoin", "round");
  svg.append(path);
  return svg;
}
// The same icon may be visible on the desktop, dock and title bar at once.
let serial = 0;
export function threadsIcon() {
  const id = `th-${++serial}-`;
  const gradient = (name, colors, radial = false) => {
    const tag = radial ? "radialGradient" : "linearGradient";
    const axis = radial ? 'cx="36%" cy="24%" r="77%"' : 'x2="0" y2="1"';
    return `<${tag} id="${id}${name}" ${axis}>${colors.map((stop, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="#${stop}"/>`).join("")}</${tag}>`;
  };
  const tack = (x, y) =>
    `<g transform="translate(${x} ${y})"><ellipse cx="2" cy="4" rx="10" ry="8" fill="#471606" opacity=".46"/><circle r="9" fill="url(#${id}pin)" stroke="#6d1308" stroke-width="1.25"/><ellipse cx="-2" cy="-4.5" rx="4" ry="2" fill="#fff" opacity=".83"/></g>`;
  return `<svg class="os-icon" aria-hidden="true" viewBox="0 0 100 100" width="100%" height="100%" stroke-linejoin="round" xmlns="http://www.w3.org/2000/svg">
<defs>
${gradient("wood", ["ffd08a", "95552f", "542713", "a75b21", "55200a"])}
${gradient("cloth", ["167f75", "0e544f", "043836"], true)}
${gradient("paper", ["fffffb", "fff6d6", "e4ca8d"])}
${gradient("pin", ["ff9b66", "ff4f21", "e12012", "9e0404", "de3d20"], true)}
</defs>
<rect x="3" y="7" width="94" height="86" rx="10" fill="url(#${id}wood)" stroke="#5c2f0b" stroke-width="2"/>
<rect x="5" y="9" width="90" height="80" rx="8" stroke="#ffdc97" fill="none" stroke-width="1.7"/>
<rect x="9" y="13" width="82" height="72" rx="5" fill="url(#${id}cloth)" stroke="#51250c" stroke-width="1.8"/>
<path d="M10 82 Q11 85 15 85 H86 Q90 85 90 82" fill="none" stroke="#ffb35c" stroke-width="2"/>
<g transform="rotate(-12 34 43)">
<rect x="14" y="22" width="42" height="48" rx="1" opacity=".4"/>
<rect x="13" y="19" width="42" height="47" fill="url(#${id}paper)" stroke="#76552c"/>
<path d="M19 35H48V55H19Z" fill="#79c3d1"/><path d="M19 49L27 41L39 55H19Z" fill="#20676b"/><path d="M26 55L41 39L48 47V55Z" fill="#19394d"/>
</g>
<g transform="rotate(10 67 60)">
<rect x="46" y="43" width="42" height="39" rx="1" opacity=".5"/>
<rect x="45" y="40" width="42" height="38" fill="url(#${id}paper)" stroke="#76552c"/>
<path d="M51 57H81M51 63H81M51 69H70" stroke="#5f7269" stroke-width="2.8"/>
</g>
<path d="M30 31Q46 45 71 52" fill="none" stroke="#601e0b" stroke-width="5" opacity=".47"/>
<path d="M30 29Q46 43 71 50" fill="none" stroke="#d52c0a" stroke-width="5"/>
<path d="M30 28Q46 42 71 49" fill="none" stroke="#ff8350" stroke-width="1.5"/>
${tack(30, 28)}${tack(71, 49)}
</svg>`;
}
