// A miniature paper theatre. The twin wings of the proscenium share a
// single engraved panel; the bird is cut from the same stock as the tickets.
const repeat = (n, line) => Array.from({ length: n }, (_, i) => line(i)).join("");
const star = (x, y, s) => `<use href="#spark" transform="translate(${x} ${y}) scale(${s})"/>`;
const scenery = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-275 0 550 340">
<defs>
  <linearGradient id="night" x2="0" y2="1"><stop stop-color="#100f29"/><stop offset=".55" stop-color="#282242"/><stop offset="1" stop-color="#ad4743"/></linearGradient>
  <linearGradient id="moon" x2="0" y2="1"><stop stop-color="#ffdda0"/><stop offset="1" stop-color="#e97742"/></linearGradient>
  <linearGradient id="silk"><stop stop-color="#380d24"/><stop offset=".31" stop-color="#c14043"/><stop offset=".72" stop-color="#681635"/><stop offset="1" stop-color="#380d24"/></linearGradient>
  <path id="spark" fill="#ffe9aa" d="M0-15Q1-1 11 0Q1 1 0 15Q-1 1-11 0Q-1-1 0-15Z"/>
  <path id="arch" d="M-204 331V218A204 204 0 0 1 204 218V331Z"/>
  <clipPath id="stage"><use href="#arch"/></clipPath>
  <path id="ridge" d="M-234 260L-162 219L-120 236L-104 231L-63 253L7 278L-234 346Z"/>
  <g id="wing">
    <path fill="#39102c" d="M-201 374V73L-37 1Q-84 140-174 213Q-151 266-131 330Z"/>
    ${repeat(5, (i) => `<path fill="url(#silk)" d="M-222 0H${-28 - i * 32}Q${-66 - i * 32} 164 -178 213Q${-148 - i * 12} 268 ${-132 - i * 20} 345H-222Z"/>`)}
    ${repeat(4, (i) => `<path fill="none" stroke="#f3a960" stroke-width="${i === 0 ? 3 : 1}" d="M${-28 - i * 7} 0Q${-66 - i * 7} 164 -178 213Q${-148 - i * 3} 268 ${-132 - i * 4} 345"/>`)}
    <path fill="#d5974e" d="M-206 209L-172 207L-167 221L-206 230Z"/>
    <path d="M-206 216L-170 211M-205 225L-168 217M-178 217Q-149 222-155 244" stroke="#ffeea9" fill="none" stroke-width="2"/>
    <path fill="#edad55" d="M-155 241L-148 250L-149 273L-165 269L-160 249Z"/>
    <circle cx="-155" cy="246" r="6" fill="#ffe2a1"/>
  </g>
</defs>
<g clip-path="url(#stage)">
  <rect x="-209" width="418" height="340" fill="url(#night)"/>
  ${repeat(64, (i) => `<circle cx="${((i * 173) % 347) - 173}" cy="${((i * i * 67) % 233) + 13}" r="${(i % 3) * 0.35 + 0.45}" fill="#ffdc89" opacity=".72"/>`)}
  <g transform="translate(0 164)">
    ${repeat(60, (i) => `<path transform="rotate(${i * 6})" stroke="#f8bb66" opacity=".65" d="M0-90V-${i % 5 === 0 ? 124 : i % 2 === 0 ? 108 : 99}"/>`)}
    <circle r="84" fill="url(#moon)"/>
    <circle r="87" stroke="#f5bb6b" fill="none"/>
    <circle r="114" stroke="#ffca84" stroke-dasharray="1 7.95" fill="none"/>
  </g>
  ${star(-86, 102, 0.8)}${star(91, 88, 0.55)}${star(103, 186, 0.65)}${star(-120, 202, 0.46)}${star(15, 50, 0.42)}
  <use href="#ridge" fill="#bd5651"/><use href="#ridge" transform="translate(0 -9) scale(-1 1)" fill="#a03942"/>
  <path fill="#522044" d="M-200 289L-99 241L-72 245L-15 277L42 263L96 237L115 251L152 227L201 265V352H-200Z"/>
  <path d="M-202 265H202V332H-202Z" fill="#221933"/>
  <path d="M-107 265H102L-26 269L84 272L-67 275L43 278L-3 283L40 285L-35 288L10 285L-46 282L16 278L-81 276L4 271L-107 267Z" fill="#f1a458"/>
  <path fill="#100f23" d="M-202 254Q-135 259-73 288Q43 315 117 270L218 244V336H-220Z"/>
  <g transform="translate(-2 160) rotate(-10)">
    <path fill="#a5442c" transform="translate(0 5)" d="M-122-28L-24 6L-74-91L17-11L38-29L88-68L56-18L90-23L115-9L90-14L40 10L-3 22L-95 75L-53 16Z"/>
    <path fill="#fbefd0" d="M-25 7L-74-91L27-9L88-68L54-10L29 12L-53 16L-122-28Z"/>
    <path fill="#f5c078" d="M-25 7L-74-91L-6-8L24 5ZM19-7L88-68L32-1Z"/>
    <path fill="#d77e42" d="M-122-28L-11 8L-53 16Z"/>
    <path fill="#fff9da" d="M-95 75L-10-12L36-10L90-23L115-9L90-14L40 10L-3 22Z"/>
    <path fill="#e9984e" d="M-95 75L-8 4L-3 22Z"/>
    <path fill="#ffce79" d="M-3 22L-8 4L90-23L40 10Z"/>
    <path fill="#bb5332" d="M40 10L90-23L90-14Z"/>
  </g>
  <use href="#wing"/><use href="#wing" transform="scale(-1 1)"/>
</g>
<g fill="none" stroke="#efb668">
  <use href="#arch" stroke-width="4"/><use href="#arch" transform="translate(0 -6) scale(1.035 1)"/>
  <path d="M-219 330V218A219 219 0 0 1 219 218V330" stroke-dasharray=".3 10" stroke-linecap="round" stroke-width="3.5"/>
  ${repeat(5, (i) => `<path d="M${-243 - i * 6} ${306 + i * 6}H${243 + i * 6}" stroke-width="${i === 0 ? 4 : 1}"/>`)}
</g>
${star(-235, 132, 0.7)}${star(249, 93, 0.4)}${star(-181, 46, 0.4)}${star(218, 61, 1)}${star(182, 33, 0.32)}
</svg>`;
export const proscenium = `data:image/svg+xml,${encodeURIComponent(scenery)}`;
