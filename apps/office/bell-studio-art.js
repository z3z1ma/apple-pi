// Line engravings on the brass rail. The dial crest is also the bell meter.
const paths = {
  bell: "M4 17C9 12 4 5 12 4C20 5 15 12 20 17ZM10 20Q12 23 14 20M12 4V2M7 14H17",
  strings: "M6 3C3 3 3 8 7 9L10 20Q12 23 14 20L19 7C21 2 17 2 16 5Q11 10 6 3ZM8 10L11 19M12 10V19M16 9L13 19",
  flute: "M2 18L18 2L22 6L6 22ZM5 15L9 19M9 14L10 15M12 11L13 12M15 8L16 9",
  play: "M6 3V21L21 12Z",
  pause: "M5 4H9V20H5ZM15 4H19V20H15Z",
  rewind: "M5 5V19M19 5L9 12L19 19Z",
  undo: "M9 5L3 11L9 17M3 11H14Q21 11 21 19",
  redo: "M15 5L21 11L15 17M21 11H10Q3 11 3 19",
  box: "M3 9V4H21V9M2 10H22V20H2ZM10 10V14H14V10M5 20V22M19 20V22",
  mix: "M3 6H7M11 6H21M3 17H13M17 17H21M7 3H11V9H7ZM13 14H17V20H13Z",
  add: "M12 4V20M4 12H20",
  close: "M5 5L19 19M19 5L5 19",
  mute: "M3 9H7L12 4V20L7 15H3ZM16 8Q20 12 16 16M19 5Q25 12 19 19",
  silent: "M3 9H7L12 4V20L7 15H3ZM16 9L22 15M16 15L22 9",
  perform: "M3 9V3H9M15 3H21V9M21 15V21H15M9 21H3V15",
  edit: "M3 16L16 3L21 8L8 21H3ZM13 6L18 11M3 16L8 21",
};
export const icon = (id) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="${id === "play" || id === "pause" ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[id]}"/></svg>`;

function spray(flip) {
  return `<g transform="translate(${flip ? 104 : 0} 0) scale(${flip ? -1 : 1} 1)">
 <path d="M48 55C27 55 18 34 15 23Q32 37 35 46Q17 41 3 30Q14 48 37 50Q23 46 8 51Q26 58 48 55" fill="#76b9a0"/>
 <path d="M45 56Q20 48 14 17M16 25Q26 16 34 21" fill="none" stroke="#b3cf93" stroke-width="1.5"/>
 <path d="M16 21C11 11 7 21 3 17Q7 14 6 11Q17 8 16 21M23 19Q29 20 34 10Q24 8 23 19" fill="#ffd59b"/>
 <path d="M20 28Q12 20 9 27Q2 24 3 30Q10 30 12 37Q19 35 20 28M12 11Q20 10 17 4Q20 2 24 6Q28 17 12 11" fill="#ff9d83"/>
 <circle cx="13" cy="29" r="3" fill="#ffdf89"/><circle cx="28" cy="33" r="2" fill="#fff6c7"/>
 </g>`;
}
export const crest = `<svg class="bs-crest" viewBox="0 0 104 60" aria-hidden="true">
 ${spray(false)}${spray(true)}
 <circle cx="52" cy="29" r="24" fill="#0a3640" stroke="#ffd08a"/>
 <path d="M52 0L54 5L52 10L50 5ZM30 26L34 28L30 30L26 28ZM74 26L78 28L74 30L70 28Z" fill="#ffdc91"/>
 <g class="bs-toll"><circle cx="52" cy="15" r="3" stroke="#e39852" stroke-width="2" fill="none"/>
 <circle cx="52" cy="41" r="4" fill="#ef9343"/>
 <path d="M37 38C45 32 38 17 52 16C66 17 59 32 67 38V41H37Z" fill="#fab655"/>
 <path d="M42 36Q46 31 45 24Q46 18 53 18Q49 20 49 26L48 36ZM37 38H67V40H37Z" fill="#fff3ad"/>
 <path d="M56 19Q62 23 61 28L64 36H59ZM43 31H61V33H43Z" fill="#b46232"/>
 </g></svg>`;
