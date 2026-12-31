import { endmark, jacket, palette, paperStock, plate, sheet } from "./bindery-press-art.js";

// The press and reader share a single imposition. Keep line records, not
// bitmaps, for the current chapter; a pasted passage can span many sheets.
const ink = "#282c2b";
const serial = (n) => String(n).padStart(2, "0");
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const measure = sheet(1, 1);
function wrap(text, font, width) {
  measure.font = font;
  const rows = [];
  const fits = (str) => measure.measureText(str).width <= width;
  for (const paragraph of text.replace(/\r\n?/g, "\n").split("\n")) {
    let line = "";
    function add(token) {
      if (line && !fits(line + token)) {
        rows.push(line);
        line = "";
      }
      line += token;
    }
    function place(word) {
      if (fits(word)) add(word);
      else for (const { segment } of graphemes.segment(word)) add(segment);
    }
    for (const word of paragraph.match(/\S+\s*|\s+/gu) ?? []) place(word);
    rows.push(line);
  }
  return rows;
}
function title(text, width, height) {
  const name = text.trim().replace(/\s+/gu, " ");
  for (let size = 72; size > 10; size -= 2) {
    const font = `bold ${size}px Georgia, serif`;
    const lines = wrap(name, font, width);
    if (lines.length * size * 1.1 <= height) return { font, lines, size };
  }
  return { font: "bold 10px Georgia,serif", lines: [name], size: 10 };
}
function cover(book, colors) {
  const name = book.title.trim() || "Untitled";
  const { lines, size } = title(name, 488, 242);
  return {
    label: name,
    draw(c) {
      jacket(c, colors, lines, size, book.pages.length);
    },
  };
}
function furniture(c, chapter, n, total, color, heading) {
  paperStock(c, n % 2 === 0);
  c.fillStyle = color;
  c.textAlign = "center";
  c.font = "bold 20px monospace";
  c.fillText(`CHAPTER ${serial(chapter)}   /   ${heading}`, 360, 63, 538);
  c.fillRect(75, 85, 570, 2);
  c.fillRect(75, 880, 570, 2);
  c.font = "italic 23px Georgia, serif";
  c.fillText(`${n + 1}   of   ${total}`, 360, 922);
}
function photograph(c, image, area, width = 536) {
  const scale = Math.min(width / image.width, area / image.height);
  const w = image.width * scale,
    h = image.height * scale;
  c.save();
  c.translate(360, 132 + area / 2);
  c.shadowColor = "#43241055";
  c.shadowBlur = 10;
  c.shadowOffsetY = 7;
  c.fillStyle = "#fffdfa";
  c.fillRect(-w / 2 - 16, -h / 2 - 16, w + 32, h + 32);
  c.shadowColor = "transparent";
  c.drawImage(image, -w / 2, -h / 2, w, h);
  c.restore();
}
const captionFont = "italic 29px Georgia, serif";
function picture(page, chapter, colors, lines) {
  const image = page.image;
  const area = 664 - lines.length * 36;
  return {
    heading: image ? "LOCAL PLATE" : "FRONTISPIECE",
    label: [image ? "Local picture" : "Illustration", ...lines].join(" "),
    draw(c) {
      if (image) photograph(c, image, area);
      else {
        const h = Math.min(417, area);
        plate(c, colors, (chapter - 1) % 3, 83, 132 + (area - h) / 2, 554, h);
      }
      c.fillStyle = ink;
      c.font = captionFont;
      lines.forEach((t, i) => c.fillText(t, 360, 196 + area + i * 36, 542));
      if (!lines.length) endmark(c, 360, 827, colors[4]);
    },
  };
}
function story(page, caption, colors) {
  const color = colors[4];
  const pages = [];
  let top;
  function next() {
    top = 131;
    pages.push([]);
  }
  function write(lines, font, lineHeight, kind) {
    if (top + lineHeight * Math.min(2, lines.length) > 854) next();
    for (const line of lines) {
      if (top + lineHeight > 854) next();
      pages.at(-1).push({ kind, line, font, y: top + lineHeight * 0.72, lineHeight });
      top += lineHeight;
    }
    top += 26;
  }
  next();
  if (page.title?.trim()) {
    const { lines, font, size } = title(page.title, 544, 254);
    write(lines, font, size * 1.14, "title");
  }
  if (caption) write(caption, captionFont, 38, "caption");
  if (page.quote) {
    const font = "italic 33px Georgia, serif";
    write(wrap(page.quote, font, 496), font, 45, "quote");
  }
  if (page.text) {
    const font = "34px Georgia, serif";
    write(wrap(page.text, font, 544), font, 46, "text");
  }
  return pages.map((rows) => prose(rows, color, page.local));
}
function prose(rows, color, local) {
  const quoted = rows.some((r) => r.kind === "quote");
  const last = rows.at(-1)?.y ?? 0;
  const offset = rows.every((r) => r.kind === "title") ? (506 - last) * 0.62 : 0;
  return {
    heading: quoted
      ? [local ? "LOCAL EXCERPT" : "EXCERPT", rows.some((r) => r.kind === "text") && "NOTES"]
          .filter(Boolean)
          .join(" + ")
      : "NOTES",
    label: rows.map((r) => r.line).join("\n"),
    draw(c) {
      for (const { font, kind, line, y, lineHeight } of rows) {
        c.font = font;
        c.fillStyle = kind === "title" || kind === "quote" ? color : ink;
        c.textAlign = kind === "title" ? "center" : "left";
        if (kind === "quote") c.fillRect(88, y - lineHeight * 0.72, 4, lineHeight);
        const x = kind === "title" ? 360 : kind === "quote" ? 116 : 88;
        c.fillText(line, x, y + offset, kind === "quote" ? 496 : 544);
      }
      if (last + offset < 749) endmark(c, 360, Math.max(448, last + offset + 98), color);
    },
  };
}
function tail(colors, chapter) {
  return {
    heading: "ENDPIECE",
    label: "Illustration",
    draw(c) {
      plate(c, colors, chapter % 3, 164, 322, 392, 248);
      endmark(c, 360, 672, colors[4]);
    },
  };
}
// A wide plate without a story can run through the fold. Never split the
// picture on a single-page reader or when its caption needs the second leaf.
function panorama(page, caption, colors) {
  if (!page.image || page.image.width < page.image.height * 1.3 || page.text || page.quote || caption.length > 3)
    return;
  const name = title(page.title || "", 540, 129);
  return (c, n) => {
    c.save();
    c.translate(n ? -360 : 360, 0);
    photograph(c, page.image, 542, 1280);
    c.restore();
    const fold = c.createLinearGradient(n ? 0 : 720, 0, n ? 46 : 674, 0);
    fold.addColorStop(0, "#2a140b55");
    fold.addColorStop(1, "#2a140b00");
    c.fillStyle = fold;
    c.fillRect(n ? 0 : 674, 116, 46, 574);
    const lines = n ? name.lines : caption;
    if (!lines.join("").trim()) return endmark(c, 360, 778, colors[4]);
    c.font = n ? name.font : captionFont;
    c.fillStyle = n ? colors[4] : ink;
    const size = n ? name.size : 29;
    lines.forEach((line, i) => c.fillText(line, 360, 782 + size * (0.28 + (i - (lines.length - 1) / 2) * 1.1), 544));
  };
}
export function compose(book, chapter) {
  const colors = palette(book);
  if (!chapter) return [cover(book, colors)];
  const page = book.pages[chapter - 1];
  const caption = page.caption ? wrap(page.caption, captionFont, 542) : [];
  const long = caption.length > 9;
  const wide = panorama(page, caption, colors);
  const leaves = [picture(page, chapter, colors, long ? [] : caption), ...story(page, long ? caption : null, colors)];
  if (leaves.length % 2) leaves.push(tail(colors, chapter));
  return leaves.map((leaf, n) => ({
    label: `Chapter ${chapter}, ${leaf.heading}. ${leaf.label}`,
    draw(c, facing) {
      if (wide && facing) {
        furniture(c, chapter, n, leaves.length, colors[4], "LOCAL PLATE");
        return wide(c, n);
      }
      furniture(c, chapter, n, leaves.length, colors[4], leaf.heading);
      leaf.draw(c);
    },
  }));
}
