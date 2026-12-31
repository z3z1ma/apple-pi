import "./study-art.css";

export function dress(root) {
  root.classList.add("st-morocco");
}

// The same cut follows a work from the catalogue to the table. Editions
// change the inks, not the landmark. Decorative only: cite the actual ref.
const inks = [
  ["#143738", "#408378", "#a4c899", "#f4b04f"],
  ["#482333", "#a0433a", "#e88a54", "#ffda81"],
  ["#1a2c4a", "#41659a", "#96b9d1", "#e57940"],
  ["#34203b", "#775276", "#d39991", "#fbd370"],
  ["#28372b", "#748346", "#e4b95e", "#c8492d"],
  ["#162d3b", "#217380", "#62aca9", "#ffc96b"],
];
const cuts = [
  // Cutter, close hauled.
  `<path d="M65 49h2v58h-2zM62 55L34 98l29-3zM70 64l23 33-23-1zM29 101q36 4 73-1l-11 11H40z"/>
   <path fill="#fff5cf" d="M61 57Q47 70 32 96l29-3ZM69 63Q90 79 91 94l-22-1ZM38 104q32 3 58-1l-3 2q-26 4-52 1Z"/>
   <path fill="var(--flare)" d="M67 49l20 4-20 5zM37 91l17-23-13 23zM72 74l12 17H72z"/>`,
  // Headland beacon.
  `<path d="M16 102l18-5 10-6 23 3 6 5 10-1 19 9-16 1 5 4H16zM39 98l7-38h14l6 36zM42 59h22v4H42zM45 58V48h16v10ZM42 48l10-7 1-6 1 6 10 7z"/>
   <path fill="#fff5cf" d="M46 65h10l1 9-13 4zM44 84l14-4 1 11-17 3zM48 50h4v6h-4zM54 50h3v6h-3zM38 101l17-5 12 1-14 1z"/>
   <path fill="var(--flare)" d="M43 59h19v1H43zM60 51l48-9v19l-48-6z"/>`,
  // A pair of firs above the lake.
  `<path d="M16 94l12 6 20-2 4 6 19 6 10 9H16zM31 103l2-23h-3l-11 6 7-12-6 3 10-17-6 3 10-25 8 23-5-3 10 16-7-4 11 17-9-5-6-1 1 23zM51 105l2-16-10 5 9-14-5 2 7-17 8 18-5-4 8 15-9-5 1 18Z"/>
   <path fill="var(--mid)" d="M35 50l-7 11 5-4-8 16 8-6-7 12 8-6zM19 101l34 9-16-1 8 4-26-6Z"/>`,
  // The observatory on the far shore.
  `<path d="M16 112l17-9 14-1 14-9 20-2 10 4 27-7v30H16zM51 98V77h51v19zM47 72h59v5H47zM51 70a25 25 0 0 1 50 0zM65 52L40 30l-6 8 26 21z"/>
   <path fill="#fff5cf" d="M55 69q2-20 21-22-12 5-13 22ZM55 80h6v15h-6zM65 80h5v13h-5zM74 80h4v12h-4zM52 74h44v1H52zM41 34l15 14-16-12z"/>`,
];

function woodcut(seed) {
  const moon = 76 + (seed % 15);
  return `<rect width="136" height="168" fill="var(--sky)"/>
    <circle cx="${moon}" cy="53" r="19" fill="var(--flare)"/>
    <path fill="#fff4cf" d="M20 48h57l-41 2zM79 61h41v2H71zM56 64h46l-26 1zM97 40h14v2H85zM11 58h34L6 60z"/>
    <path fill="var(--mid)" d="M10 71l24-8 22 11 11-2 19 5 18-10 11 4 10-7v53H10Z"/>
    <path fill="currentColor" opacity=".72" d="M9 76l27-6 28 12 16 1 31-9 14 2v12H9z"/>
    <path fill="#ffedbd" d="M12 85h112v2H12zM21 89h50l-43 2zM78 93h41l-52 2zM51 96h31l-47 2zM19 104h46l-51 2zM67 108h44l-23 2zM24 113h83l-36 2z"/>
    <g fill="currentColor">${cuts[seed % cuts.length]}</g>
    <path fill="currentColor" d="M0 114l43 4 31-2 15 2 47-5v10H0zM98 100h18l-23 2zM85 113h29l-23 1zM47 46q6-2 8 1 4-5 10-4-7 2-9 7-3-4-9-4zM61 39q3-1 5 1 3-4 7-4l-7 6z"/>`;
}

const arch = `<path fill="currentColor" fill-rule="evenodd" d="M0 0H136V168H0ZM17 116V70a51 51 0 0 1 102 0v46Z"/>
  <g stroke="#f4cd83" fill="none"><path d="M8 8H128V160H8z"/>
  <path stroke-width="2" d="M15 119V70a53 53 0 0 1 106 0v49Z"/></g>
  <path fill="#f4cd83" d="M14 14h24Q21 22 14 39zM122 14H98q17 8 24 25zM21 147h39l-9 2zM115 147H76l9 2zM68 142l4 6-4 6-4-6z"/>
  <text x="69" y="138" text-anchor="middle" fill="#ffdf9f" style="font: bold 12px Georgia, serif;letter-spacing:2px">EX LIBRIS</text>`;

export function bookplate(card, size = "large") {
  const [work, edition] = String(card.ref).split("@");
  let seed = 17;
  for (const ch of work) seed = Math.imul(seed ^ ch.codePointAt(0), 16777619) >>> 0;
  const index = ((seed >>> 14) + (Number(edition) || 0)) % inks.length;
  const [ink, mid, sky, flare] = inks[index] ?? inks[0];
  const plate = document.createElement("span");
  plate.className = size === "miniature" ? "st-plate st-miniature" : "st-plate";
  plate.setAttribute("aria-hidden", "true");
  plate.style.cssText = `color:${ink};--mid:${mid};--sky:${sky};--flare:${flare}`;
  plate.innerHTML = `<svg viewBox="0 0 136 168" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">${woodcut(seed)}${arch}</svg>`;
  return plate;
}
