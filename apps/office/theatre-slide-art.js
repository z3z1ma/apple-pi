// Original frontispieces. Keep each plate in its own SVG image so the inks,
// masks and press marks can repeat across a whole tray of miniature slides.
const repeat = (n, draw) => Array.from({ length: n }, (_, i) => draw(i)).join("");
const use = (id, x, y, size = 1, angle = 0) =>
  `<use href="#${id}" transform="translate(${x} ${y}) rotate(${angle}) scale(${size})"/>`;
const birds = `<path id="bird" d="M-34 8Q-20-9-2-1Q8-20 30-16Q12-11 1 7Q-16-2-34 8Z"/>`;

function folio() {
  return `<defs>
  <linearGradient id="dawn" x2="0" y2="1"><stop stop-color="#99b8ac"/><stop offset=".34" stop-color="#ede0b9"/><stop offset=".62" stop-color="#ffd39f"/><stop offset="1" stop-color="#efb27a"/></linearGradient>
  <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#d03513"/><stop offset=".8" stop-color="#f56535"/></linearGradient>
  <linearGradient id="stone" x2="0" y2="1"><stop stop-color="#223931"/><stop offset="1" stop-color="#5f877a"/></linearGradient>
  <linearGradient id="lake" x2="0" y2="1"><stop stop-color="#f7e5bf"/><stop offset=".73" stop-color="#77aaa0"/></linearGradient>
  <pattern id="grain" width="9" height="9" patternUnits="userSpaceOnUse"><path d="M0 1H9" stroke="#fff9df" stroke-opacity=".21"/></pattern>
  <path id="mist" d="M-238 0H-41a8 8 0 0 0 0-16h-80a5 5 0 0 1 0-10H65a5 5 0 0 1 0 10h-69a8 8 0 0 0 0 16h217a4 4 0 0 1 0 8h-450Z"/>
  <g id="pine"><path d="M0 0L-4-76L1-149L3-66L6 0Z"/>
  ${repeat(10, (i) => `<path transform="translate(0 ${-131 + i * 11}) scale(${0.22 + i * 0.092})" d="M-48 2L-32-7L-39-6L-18-13L-13-21L0-27L14-23L12-20L42-6L26-8L46 4L17-1L24 4L0 1L-25 5L-21-2Z"/>`)}
  </g>${birds}</defs>
  <rect width="700" height="900" fill="url(#dawn)"/>
  <circle cx="390" cy="307" r="218" fill="url(#sun)"/>
  <g fill="#fff0cf" opacity=".85">${use("mist", 71, 183, 0.93)}${use("mist", 604, 317, 1.1)}${use("mist", 35, 353, 0.67)}</g>
  <g fill="#192e28">${use("bird", 188, 255, 1.22, -12)}${use("bird", 123, 299, 0.77, 17)}${use("bird", 280, 212, 0.56, 5)}${use("bird", 317, 182, 0.42, 2)}</g>
  <path fill="#b2a78b" d="M0 371L64 422L106 425L222 503L419 543L542 482L571 472L684 380L700 380V650H0Z"/>
  <path fill="url(#stone)" d="M-20 549Q129 510 202 447L220 438L310 345L342 345L357 349L385 343L429 399L451 420Q530 515 729 567V620H-20Z"/>
  <path fill="#fff2da" d="M151 483L220 438L310 344L341 345L355 348L385 341L429 399L448 418L481 457L411 410L437 450L371 388L404 452L376 423L352 371L349 397L334 381L298 440L302 406L249 473L257 446L206 491L264 418Z"/>
  <path fill="#152f2b" d="M385 345L428 400L453 422Q536 510 705 555L701 594L522 576L481 536L459 528L404 460L470 505L417 446L502 505L395 394L410 398Z"/>
  <g fill="none" stroke="#e4d6b2" stroke-width="2" opacity=".45">${repeat(9, (i) => `<path d="M${345 - i * 11} ${405 + i * 9} Q${305 - i * 12} ${495 + i * 6} ${88 - i * 13} 571"/>`)}</g>
  <path fill="#26493e" d="M0 479L97 528L114 526L236 573L365 605H0Z"/>
  <rect width="700" height="140" y="586" fill="url(#lake)"/>
  <g fill="#fff2d3">${use("mist", 560, 562, 0.98)}${use("mist", 70, 579, 0.7)}</g>
  <g stroke="#fcf2d9" stroke-width="2" opacity=".74">${repeat(19, (i) => `<path d="M${(i * 163) % 560} ${589 + i * 6}h${90 + ((i * 39) % 230)}"/>`)}</g>
  <rect width="700" height="900" fill="url(#grain)"/>
  <path fill="#356154" d="M0 615Q77 610 251 691L725 729V901H0Z"/>
  <g fill="#17362e"><path d="M-20 842L227 785L293 744L321 747L376 711L461 705L558 651L701 639V901H-20Z"/>${repeat(25, (i) => use("pine", 333 + i * 16, 766 - i * 4, 0.39 + ((i * 3) % 7) / 20 + i * 0.025))}</g>
  <g fill="#142721">${use("pine", 51, 818, 2.56)}${use("pine", 154, 847, 1.52)}${use("pine", 226, 840, 0.94)}<path d="M0 724L270 799L700 859V900H0Z"/></g>`;
}

function eclipse() {
  return `<defs>
  <radialGradient id="night" cx=".78" cy=".44" r=".74"><stop stop-color="#a7a4ff"/><stop offset=".52" stop-color="#5943c8"/><stop offset=".82" stop-color="#221c51"/><stop offset="1" stop-color="#111322"/></radialGradient>
  <radialGradient id="planet" cx=".29" cy=".73" r=".77"><stop stop-color="#090a18"/><stop offset=".63" stop-color="#141228"/><stop offset=".85" stop-color="#382469"/><stop offset=".965" stop-color="#9c87ff"/><stop offset="1" stop-color="#f9f8ff"/></radialGradient>
  <radialGradient id="satellite" cx=".26" cy=".2" r=".83"><stop stop-color="#fffce8"/><stop offset=".57" stop-color="#d4fa61"/><stop offset="1" stop-color="#739636"/></radialGradient>
  <path id="star" d="M0-31Q2-2 26 0Q2 2 0 31Q-2 2-26 0Q-2-2 0-31Z"/>
  <g id="orbits" fill="none" stroke="#f0eaff">${repeat(6, (i) => `<ellipse rx="${442 + 16 * i}" ry="${61 + 8 * i}" opacity="${0.9 - i * 0.11}"/>`)}</g>
  <clipPath id="front"><rect width="1200" height="200" x="-600"/></clipPath>
  </defs><rect width="700" height="900" fill="url(#night)"/>
  <g fill="#fcfcf1">${repeat(123, (i) => `<circle cx="${(i * 449) % 699}" cy="${(i * i * 227) % 899}" r="${(i % 4) * 0.44 + 0.55}" opacity="${0.25 + (i % 7) / 10}"/>`)}${use("star", 181, 165, 0.59)}${use("star", 114, 702, 1.31)}${use("star", 515, 726, 0.73)}</g>
  <g transform="translate(390 443) rotate(-35)"><use href="#orbits"/>
  <circle r="254" fill="url(#planet)"/>
  <circle r="288" stroke="#d5fb60" stroke-dasharray="2 10.57" stroke-width="10" fill="none"/>
  <circle r="317" stroke="#efeaff" stroke-opacity=".52" fill="none"/>
  <use href="#orbits" clip-path="url(#front)"/>
  <path d="M-519 0C-515 138 518 139 522 0" fill="none" stroke-width="4" stroke="#d4fa61"/>
  <circle cx="-229" cy="-176" r="43" fill="url(#satellite)"/>
  <g fill="#d4fa61">${use("star", 226, 95, 1.7, 35)}<circle cx="-278" cy="64" r="12"/><circle cx="-305" cy="65" r="5"/></g></g>`;
}

function tide() {
  return `<defs>
  <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#488eff"/><stop offset=".65" stop-color="#b3f1fb"/></linearGradient>
  <linearGradient id="water" x2="0" y2="1"><stop stop-color="#46c5e2"/><stop offset="1" stop-color="#0846be"/></linearGradient>
  <g id="sail"><path fill="#fffbe8" d="M-73-4L-1-180V-11ZM8-147Q19-72 58-14L8-10Z"/><path fill="#0a2868" d="M-88 0L76-7L47 10L-65 11Z"/><path fill="#f86428" d="M8-168V-180L38-180Z"/></g>
  <path id="cloud" d="M-250 0Q-225-35-151-26Q-79-88-10-35Q19-52 49-38Q76-64 124-27Q152-34 177-15Q191-21 225 0Z"/>
  ${birds}</defs>
  <rect width="700" height="900" fill="url(#sky)"/>
  <circle cx="289" cy="297" r="165" fill="#fff29a"/>
  <g fill="#fffbe8">${use("cloud", 54, 207, 1.04)}${use("cloud", 520, 334, 1.05)}${use("cloud", 141, 368, 0.5)}</g>
  <g fill="#113c91">${use("bird", 360, 167, 1.2, 10)}${use("bird", 437, 136, 0.88, -5)}${use("bird", 475, 205, 0.58, 18)}</g>
  <path fill="#4980ce" d="M0 423Q95 383 171 432Q229 393 303 459Q325 443 428 477L627 419L711 449V504H0Z"/>
  <rect y="496" width="700" height="404" fill="url(#water)"/>
  <path fill="#fff29a" d="M211 496H380L273 507L403 515L165 528L315 537L106 547L241 533L127 526L313 512L220 505Z"/>
  <g transform="translate(542 408) rotate(2)"><path fill="#fffdea" d="M-24 8L-13-112H13L24 8Z"/><path fill="#fe6543" d="M-18-64L-16-88H16L18-64ZM-21-16L-19-40H19L21-16Z"/>
  <path fill="#062362" d="M-25-110V-116H-15V-140L0-157L15-140V-116H25V-110ZM-5 7V-11H5V7Z"/><path fill="#fcf7b6" d="M-9-121V-137H9V-121Z"/></g>
  <path fill="#1547aa" d="M700 335L602 395L501 403L467 436L385 462L336 504L540 501L514 517L700 517Z"/>
  <path fill="#287e94" d="M700 335L617 408L480 422L501 403L602 390Z"/>
  <path fill="#082865" d="M700 347L658 398L644 397L637 451L620 414L600 439L588 474L582 429L548 447L519 516H700Z"/>
  <g opacity=".79" stroke="#bdeeff" stroke-width="2">${repeat(48, (i) => `<path d="M${(79 * i) % 700} ${529 + ((i * 877) % 250)}l${15 + ((i * i) % 90)} -3"/>`)}</g>
  ${use("sail", 411, 572, 0.42)}${use("sail", 217, 677, 1.19)}
  <path fill="#c3efff" d="M0 711Q176 675 304 717T700 648V901H0Z"/>
  <path fill="#0a52bf" d="M0 711Q176 681 304 723T700 653V901H0Z"/>
  <path fill="#8cdbfd" d="M0 880Q110 693 350 761T700 809V900H0Z"/>
  <path fill="#0931a1" d="M0 885Q110 704 350 765T700 816V900H0Z"/>
  <g fill="none" stroke="#8cdbfd" stroke-width="2" opacity=".5">${repeat(8, (i) => `<path transform="translate(0 ${i * 9})" d="M0 903Q110 722 350 783T700 834"/>`)}</g>`;
}

function orchard() {
  return `<defs>
  <linearGradient id="plum" x1=".18" y1=".18" x2=".65" y2=".96"><stop stop-color="#ff9873"/><stop offset=".45" stop-color="#ff6647"/><stop offset="1" stop-color="#bc1d46"/></linearGradient>
  <linearGradient id="cheek" x2=".38" y2=".98"><stop stop-color="#ffe8a7"/><stop offset="1" stop-color="#ff7446"/></linearGradient>
  <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="4" cy="4" r="2" fill="#fff6ca"/><circle cx="12" cy="12" r="1" fill="#fff6ca"/></pattern>
  <g id="leaf"><path d="M0 0Q53-112 251-53Q195 73 0 0Z"/>
  <path fill="none" stroke="#f7dfa0" stroke-width="2" d="M0 0Q141-6 234-48${repeat(8, (i) => `M${25 + i * 23} ${-3 - i * i * 0.63}q35-18 42-${36 - i}`)}"/></g>
  <g id="flower"><g fill="#ffe8c4">${repeat(5, (i) => `<ellipse rx="18" ry="31" cy="-23" transform="rotate(${i * 72})"/>`)}</g><circle r="15" fill="#ff9f48"/><circle r="5" fill="#611e2f"/></g>
  <g id="fruit"><path fill="url(#plum)" d="M0-139C122-208 213-67 145 75C109 141 38 162-12 168C-96 171-180 90-184-29C-186-121-80-185 0-139Z"/>
  <path fill="url(#cheek)" d="M0-139C88-144 112 83-12 168C92 80 62-130 0-139Z"/>
  <path fill="url(#dots)" opacity=".68" d="M-176 7Q-201-118-89-141Q-79-19-176 7Z"/>
  <path fill="#54192d" d="M-4-133Q-31-197-63-206L-55-219Q-12-198 2-132Z"/></g></defs>
  <rect width="700" height="900" fill="#6b1738"/>
  <circle cx="398" cy="410" r="294" fill="#f59983"/>
  <path d="M40 955Q2 303 803 64M221 436Q240 221 42-57M135 586Q443 632 770 392" fill="none" stroke="#48252c" stroke-width="18"/>
  <g fill="#244b3d">${use("leaf", 151, 172, 1.27, -36)}${use("leaf", 180, 215, 0.95, -150)}${use("leaf", 211, 377, 1.36, 203)}${use("leaf", 490, 227, 1.39, 3)}${use("leaf", 525, 535, 1.2, 74)}${use("leaf", 54, 773, 1.48, 22)}${use("leaf", 432, 554, 1.24, 123)}</g>
  <g fill="#597749">${use("leaf", 198, 225, 1.01, -5)}${use("leaf", 230, 340, 0.98, -49)}${use("leaf", 472, 224, 1.13, -38)}${use("leaf", 68, 712, 1.01, -148)}</g>
  ${use("fruit", 514, 341, 1.12, 24)}${use("fruit", 220, 480, 1.06, -23)}${use("fruit", 407, 714, 0.89, -10)}
  <g fill="#1d443c">${use("leaf", 545, 511, 1.52, 178)}${use("leaf", 423, 239, 1.09, 17)}${use("leaf", 167, 277, 0.85, 100)}${use("leaf", 321, 809, 1.21, -9)}</g>
  ${use("flower", 148, 171, 0.89, 21)}${use("flower", 92, 216, 0.6, 7)}${use("flower", 573, 500, 1.04, 18)}${use("flower", 620, 566, 0.62, 42)}${use("flower", 163, 724, 0.78, 26)}`;
}

const plates = { folio, eclipse, tide, orchard };
const images = new Map();
export function plate(id) {
  if (!images.has(id)) {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 700 900" width="700" height="900">${plates[id]()}</svg>`;
    images.set(id, `data:image/svg+xml,${encodeURIComponent(svg)}`);
  }
  return images.get(id);
}
