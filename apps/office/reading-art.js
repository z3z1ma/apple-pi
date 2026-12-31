// The light and the desk share the book's coordinate system. One texture
// per material, rather than redrawing a room every time the light moves.
function texture(wood) {
  const tile = document.createElement("canvas");
  const w = (tile.width = wood ? 896 : 196),
    h = (tile.height = wood ? 446 : 196);
  const ctx = tile.getContext("2d");
  const image = ctx.createImageData(w, h);
  let seed = 313;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const grain = Array.from({ length: h * 2 }, () => random() - 0.5);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let v = (random() - 0.5) * 64;
      if (wood) {
        const u = (2 * Math.PI * x) / w,
          t = (2 * Math.PI * y) / h;
        const wave =
          2 * y +
          4 * Math.sin(u + Math.sin(t * 4)) +
          1.6 * Math.sin(2 * u + t * 8) +
          12 * Math.cos(u + t) * Math.sin(t * 2);
        v += grain[Math.floor(wave + h * 2) % (h * 2)] * 78 + 24 * Math.sin(wave * 0.52) + 18 * Math.sin(wave * 0.159);
      }
      image.data.fill(v > 0 ? 255 : 0, i, i + 3);
      image.data[i + 3] = Math.abs(v);
    }
  ctx.putImageData(image, 0, 0);
  return `url(${tile.toDataURL()})`;
}
export function deskMaterials(root) {
  root.style.setProperty("--rd-grain", texture(true));
  root.style.setProperty("--rd-tooth", texture(false));
}

// Hand-drawn, fixed markup only. The ivory underside and brass chain stay
// visible with the light off so the switch is never lost in the dark.
const lamp = `<svg aria-hidden="true" viewBox="0 0 266 130" xmlns="http://www.w3.org/2000/svg">
<defs>
 <linearGradient id="bank-brass"><stop stop-color="#43220c"/><stop offset=".1" stop-color="#b88438"/><stop offset=".24" stop-color="#ffe6a1"/><stop offset=".35" stop-color="#a96c2e"/><stop offset=".61" stop-color="#643713"/><stop offset=".9" stop-color="#f9cb6b"/><stop offset="1" stop-color="#5a3317"/></linearGradient>
 <radialGradient id="bank-dome" cx="35%" cy="23%" r="73%"><stop stop-color="#fff5bb"/><stop offset=".25" stop-color="#cf9645"/><stop offset=".66" stop-color="#71431c"/><stop offset=".87" stop-color="#44200e"/><stop offset=".95" stop-color="#eebb66"/><stop offset="1" stop-color="#49210c"/></radialGradient>
 <linearGradient id="bank-green" x2="0" y2="1"><stop stop-color="#081e1a"/><stop offset=".12" stop-color="#0c573e"/><stop offset=".24" stop-color="#23ab73"/><stop offset=".31" stop-color="#5ecb8e"/><stop offset=".36" stop-color="#27ac72"/><stop offset=".56" stop-color="#018055"/><stop offset=".86" stop-color="#004136"/><stop offset="1" stop-color="#0b201d"/></linearGradient>
 <linearGradient id="bank-ends"><stop stop-color="#032525"/><stop offset=".064" stop-color="#75f5ba" stop-opacity=".4"/><stop offset=".11" stop-color="#0d2721" stop-opacity=".15"/><stop offset=".23" stop-color="#104537" stop-opacity="0"/><stop offset=".76" stop-color="#154938" stop-opacity="0"/><stop offset=".93" stop-color="#022827" stop-opacity=".5"/><stop offset=".96" stop-color="#63e499" stop-opacity=".35"/><stop offset="1" stop-color="#051a19"/></linearGradient>
 <radialGradient id="bank-bulb"><stop stop-color="white"/><stop offset=".65" stop-color="#fff8bd"/><stop offset="1" stop-color="#f5af54"/></radialGradient>
 <path id="bank-glass" d="M29 67Q26 18 54 16Q130 10 210 16Q235 17 235 67Q234 77 220 77L44 77Q31 77 29 67Z"/>
</defs>
<ellipse cx="132" cy="45" rx="59" ry="44" fill="#23130b"/><ellipse cx="132" cy="42" rx="58" ry="42" fill="url(#bank-dome)"/>
<ellipse cx="132" cy="41" rx="49" ry="36" stroke="#e5ac49" stroke-width="2" fill="none"/>
<g class="rd-pivot">
<path d="M30 49H20V39Q20 6 51 6H213Q245 6 245 39V49H233" fill="none" stroke="#653e1b" stroke-width="8"/>
<path d="M30 48H20V37Q20 5 51 5H213Q245 5 245 37V48H233" fill="none" stroke="#f1bc65" stroke-width="3.5"/>
<path d="M30 47H20V36Q20 4 51 4H213Q245 4 245 36V47H233" fill="none" stroke="#fff7bd"/>
<path fill="url(#bank-brass)" d="M125 0h14v19h-14zM10 41h23v13H10zM233 41h22v13h-22z"/>
<circle cx="20" cy="48" r="9" fill="url(#bank-dome)"/><circle cx="245" cy="48" r="9" fill="url(#bank-dome)"/>
<g class="rd-glass"><use href="#bank-glass" fill="url(#bank-green)"/><use href="#bank-glass" fill="url(#bank-ends)"/>
<path d="M47 30Q55 21 147 24L91 27L83 35L49 36Z M159 24L178 25L184 33H162Z M182 25L200 26L209 34L188 33Z" fill="#cfffdc" opacity=".38"/>
<path d="M45 60Q134 51 223 60M43 64Q136 55 224 64" fill="none" stroke="#80edb0" opacity=".19"/>
</g>
<ellipse cx="132" cy="72" rx="100" ry="10" fill="#543310" stroke="#032022" stroke-width="3"/>
<ellipse cx="132" cy="72" rx="98" ry="8" fill="#ab9369"/>
<ellipse class="rd-bulb" cx="132" cy="72" rx="98" ry="8" fill="url(#bank-bulb)"/>
<g class="rd-chain"><path d="M217 74v35" stroke="#382418" stroke-width="2.5"/><path d="M217 74v35" stroke="#ffd379" stroke-width="3" stroke-dasharray="2.4 1.4"/><path d="M214 107h6l2 10h-10Z" fill="url(#bank-brass)"/><circle cx="217" cy="118" r="5" fill="url(#bank-dome)"/></g>
</g></svg>`;

export function lampSwitch(root, session) {
  const b = document.createElement("button");
  b.className = "rd-lamp";
  b.type = "button";
  b.innerHTML = lamp;
  let start, dragged;
  function light() {
    root.classList.toggle("rd-dim", !session.lit);
    b.setAttribute("aria-pressed", String(session.lit));
    b.title = "Reading lamp · Click to switch, drag or use arrow keys to aim";
    b.setAttribute("aria-label", b.title);
    const aim = session.aim ?? 0.35;
    root.style.setProperty("--rd-light", `${100 * aim}%`);
    root.style.setProperty("--rd-tilt", `${(aim - 0.5) * -14}deg`);
  }
  function aim(value) {
    session.aim = Math.min(0.96, Math.max(0.04, value));
    light();
  }
  b.onpointerdown = (e) => {
    if (e.button || !e.isPrimary) return;
    b.setPointerCapture(e.pointerId);
    start = { x: e.clientX, aim: session.aim ?? 0.35 };
    dragged = false;
  };
  b.onpointermove = (e) => {
    if (!start || !b.hasPointerCapture(e.pointerId)) return;
    const dx = e.clientX - start.x;
    if (Math.abs(dx) > 4) dragged = true;
    if (dragged) aim(start.aim + dx / 200);
  };
  b.onlostpointercapture = () => {
    start = null;
    if (dragged) session.save();
  };
  b.onkeydown = (e) => {
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    aim((session.aim ?? 0.35) + (e.key === "ArrowLeft" ? -0.08 : 0.08));
    session.save();
  };
  b.onclick = (e) => {
    if (e.detail && dragged) return;
    session.setLight(!session.lit);
    light();
    session.save();
  };
  light();
  return b;
}
