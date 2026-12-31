const icons = {
  leave: "M19 12H4m7-7-7 7 7 7",
  menu: "m6 9 6 6 6-6",
  undo: "M4 10h10a6 6 0 0 1 0 12h-4M10 4l-6 6 6 6",
  redo: "M20 10H10a6 6 0 0 0 0 12h4M14 4l6 6-6 6",
  play: "M6 3v18l14-9Z",
  hold: "M6 4h3v16H6zM15 4h3v16h-3z",
  close: "M5 5l14 14M19 5 5 19",
  blank: "M13 3H5v18h14V9l-6-6v6h6M8 14h8m-4-4v8",
  reels: "M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM12 21h10M12 7h.1M12 17h.1M7 12h.1M17 12h.1",
  project: "M3 4h18v13H3zM12 18v3m-4 0h8M10 8v5l5-2.5z",
  tools: "m12 3 10 5-10 5L2 8zm-9 9 9 5 9-5M3 16l9 5 9-5",
};
export function icon(name) {
  return `<svg class="mo-icon" viewBox="0 0 24 24" fill="${["play", "hold"].includes(name) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="${icons[name]}"/></svg>`;
}

// A tiny folding theatre and a pair of tied-back wings. All trim is inert;
// the drawing always ends outside the film's 16:9 safe area.
export const crest = `<svg class="mo-crest" viewBox="0 0 56 48" aria-hidden="true">
  <path d="M2 14 28 1l26 13v30H2Z" fill="#ffcb72"/>
  <path d="M6 15 28 5l22 10v24H6Z" fill="#112039"/>
  <path d="M17 39Q27 24 40 26L49 39Z" fill="#58aeac"/>
  <path d="M9 38Q21 24 38 39Z" fill="#89ded1"/>
  <path d="M28 10l2 5 6 1-5 3 1 6-4-3-5 3 1-6-5-3 6-1Z" fill="#ffe399"/>
  <path d="M4 13h17q-3 11-11 15l5 13H4Zm48 0H35q3 11 11 15l-5 13h11Z" fill="#ff795e"/>
  <path d="M4 14h10L6 27Zm48 0H42l8 13Z" fill="#c14344"/>
  <path stroke="#ffdf80" stroke-width="3" d="M3 28h8m34 0h8M2 42h52"/>
  <path stroke="#c55b3c" stroke-width="2" d="M1 45h54"/>
</svg>`;

const wing = `<svg viewBox="0 0 100 500" preserveAspectRatio="none" aria-hidden="true">
  <path d="M0 0H99Q94 193 39 292Q73 375 80 500H0Z" fill="#70233a"/>
  <path d="M0 0H95Q88 176 36 290Q72 396 75 500H0Z" fill="#cc403b"/>
  <path d="M10 0H40L15 294 31 500H9ZM63 0L27 293Q54 181 78 0ZM23 289Q56 369 65 500H44Z" fill="#8c2335"/>
  <path d="M0 0H13L5 284 13 500H0ZM43 0H59L16 280ZM23 303 43 500H32Z" fill="#ff7954"/>
  <path d="M89 0Q84 149 32 286M32 296Q61 394 70 500" fill="none" stroke="#ffbb59" stroke-width="3"/>
  <path d="M0 282 41 287v12l-41-4Z" fill="#a96732"/>
  <path d="M0 282 41 287v7l-41-3Z" fill="#ffc967"/>
  <path d="M41 292q14 7 14 30" fill="none" stroke="#ffcd75" stroke-width="3"/>
  <path d="M54 316 65 342H46Z" fill="#ffa942"/>
  <ellipse cx="54" cy="318" rx="6" ry="3.5" fill="#ffe399"/>
</svg>`;

export const proscenium = `<div class="mo-trim" aria-hidden="true">
  <div class="mo-footlights"></div><div class="mo-wing">${wing}</div><div class="mo-wing mo-right">${wing}</div>
  <div class="mo-crown">✦</div></div>`;
