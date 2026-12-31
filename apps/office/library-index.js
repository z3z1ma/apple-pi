import * as T from "./graphics.js";
import { canvas } from "./library-craft.js";

function lineEnd(c, rest, width, last) {
  let word = 0,
    end = 0;
  for (const char of rest) {
    if (c.measureText(rest.slice(0, end) + char + (last ? "…" : "")).width > width) break;
    end += char.length;
    if (char === " ") word = end;
  }
  return word > 0 && !last ? word : end;
}
// The index and the four face-out books beside it must always refer to
// exactly the same edition, even while the host refreshes the collection.
export function lettering(c, text, width, limit) {
  const lines = [];
  let rest = String(text ?? "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);
  while (rest && lines.length < limit) {
    const last = lines.length === limit - 1;
    if (c.measureText(rest).width <= width) {
      lines.push(rest);
      break;
    }
    const cut = lineEnd(c, rest, width, last);
    lines.push(rest.slice(0, cut).trimEnd() + (last ? "…" : ""));
    rest = rest.slice(cut).trimStart();
  }
  return lines;
}
function imprint(c, row, i, number, color) {
  const x = 40 + (i % 2) * 422,
    y = 103 + Math.floor(i / 2) * 198;
  c.fillStyle = "#7339112b";
  c.fillRect(x + 3, y + 5, 392, 175);
  c.fillStyle = "#fff1d0";
  c.fillRect(x, y, 392, 175);
  c.fillStyle = color;
  c.fillRect(x, y, 8, 175);
  c.font = "bold 19px monospace";
  c.fillText(`Nº ${String(number).padStart(2, "0")}`, x + 25, y + 34);
  c.fillStyle = "#292c32";
  c.font = "bold 27px Georgia";
  lettering(c, row.title, 347, 3).forEach((line, n) => c.fillText(line, x + 25, y + 68 + n * 29));
  c.fillStyle = color;
  c.font = "19px system-ui";
  c.fillText(lettering(c, row.subtitle, 347, 1)[0] ?? "", x + 25, y + 155);
}
function catalog(c, rows, page, failed, color) {
  const count = rows.length;
  c.fillStyle = "#e1bb87";
  c.fillRect(0, 0, 896, 610);
  c.fillStyle = color;
  c.fillRect(0, 0, 896, 79);
  c.fillRect(0, 505, 896, 105);
  c.font = "bold 26px monospace";
  c.fillStyle = "#ffedc2";
  c.fillText("C A T A L O G U E", 38, 50);
  c.textAlign = "right";
  c.fillText(failed ? "—" : `${count} ${count === 1 ? "entry" : "entries"}`, 852, 50);
  c.textAlign = "center";

  c.fillText("‹  PREV", 115, 566);
  c.fillText("NEXT  ›", 781, 566);
  c.fillText(`${page + 1}  /  ${Math.max(1, Math.ceil(count / 4))}`, 448, 566);

  if (!count) {
    c.fillStyle = "#342619";
    c.font = "36px Georgia";
    c.fillText(failed ? "Read unavailable" : "No current records", 448, 294);
  }
  c.textAlign = "left";
  const start = page * 4;
  rows.slice(start, start + 4).forEach((row, i) => imprint(c, row, i, start + i + 1, color));
}
export function catalogue(kit, f, [kind, label, color], jackets) {
  const { ctx, texture, material } = canvas(896, 610);
  f.place(new T.Mesh(new T.PlaneGeometry(1.84, 1.25), material), 0, 1.62, 0.236);
  f.action(`index-${kind}`, `Browse ${label}`, kind, 0, 1.62, 0.236, 1.84, 1.25, 0.08, {
    frontOnly: true,
    point: { width: 1.84, height: 1.25 },
  });
  const empty = [];
  let page = 0,
    rows = [],
    failed;
  for (let i = 0; i < 4; i++) {
    const card = () => rows[page * 4 + i];
    f.action(
      `${kind}-card-${i}`,
      () => card()?.title || `Browse ${label}`,
      kind,
      ((i % 2) - 0.5) * 0.868,
      1.855 - Math.floor(i / 2) * 0.406,
      0.289,
      0.79,
      0.35,
      0.046,
      { frontOnly: true, ref: () => card()?.ref },
    );
  }
  function draw() {
    catalog(ctx, rows, page, failed, color);
    texture.needsUpdate = true;
    jackets.forEach((bind, i) => bind(rows[page * 4 + i]));
  }
  for (const dir of [-1, 1]) {
    const name = dir > 0 ? "Next" : "Previous";
    f.action(
      `${kind}-page-${dir}`,
      () => (rows.length > 4 ? `${name} four · ${label}` : `Page count · ${label}`),
      kind,
      dir * 0.68,
      1.103,
      0.293,
      0.452,
      0.189,
      0.06,
      {
        frontOnly: true,
        run() {
          if (rows.length <= 4) return failed ? "Read unavailable" : "One page in this catalogue.";
          const pages = Math.ceil(rows.length / 4);
          page = (page + dir + pages) % pages;
          draw();
          kit.sound("paper");
        },
      },
    );
  }
  return (data) => {
    const next = data?.[kind] ?? empty;
    const error = data?.errors?.[kind];
    if (rows !== next || error !== failed) {
      rows = next;
      failed = error;
      page = Math.min(page, Math.max(0, Math.ceil(rows.length / 4) - 1));
      draw();
    }
  };
}
