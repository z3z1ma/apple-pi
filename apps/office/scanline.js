// Object URLs can disappear as soon as the desk closes. Copy only decoded
// local pixels, never fetch a URL or serialize a full-resolution gallery.
function picture(node, copy, viewport) {
  copy.removeAttribute("src");
  copy.removeAttribute("srcset");
  copy.removeAttribute("loading");
  copy.removeAttribute("alt");
  const rect = node.getBoundingClientRect();
  copy.style.width = `${rect.width}px`;
  copy.style.height = `${rect.height}px`;
  if (!rect.width || !rect.height || (viewport && (rect.bottom <= viewport.top || rect.top >= viewport.bottom))) return;
  if (!node.complete || !node.naturalWidth || !/^(blob:|data:image\/)/i.test(node.currentSrc)) return;
  const bitmap = document.createElement("canvas");
  const scale = Math.min(
    1,
    1280 / Math.max(node.naturalWidth, node.naturalHeight),
    Math.max(rect.width / node.naturalWidth, rect.height / node.naturalHeight),
  );
  bitmap.width = Math.ceil(node.naturalWidth * scale);
  bitmap.height = Math.ceil(node.naturalHeight * scale);
  try {
    bitmap.getContext("2d").drawImage(node, 0, 0, bitmap.width, bitmap.height);
    copy.src = bitmap.toDataURL();
  } catch {
    // An unreadable image shouldn't cost the rest of the desk.
  }
}

function surface(node, copy) {
  if (node.matches(".dk-words,.dk-native") && !node.getClientRects().length) return true;
  if (node.matches("textarea,input,select,[contenteditable],.dk-chips,.dk-picker")) {
    copy.removeAttribute("value");
    return true;
  }
  if (node.hidden || node.matches(".os-wall")) return true;
  if (node instanceof HTMLCanvasElement) {
    // A canvas without scripts can collapse to its fallback contents in
    // foreignObject. Make the bitmap itself the CSS replaced content.
    try {
      copy.style.content = `url(${node.toDataURL("image/jpeg", 0.94)})`;
    } catch {
      // Tainted canvases, like unreadable images, stay blank.
    }
    return true;
  }
  return false;
}

function outsidePage(node, copy, viewport) {
  if (viewport && node.matches("article")) {
    // Don't serialize pages of old transcript or let fallback font metrics
    // accumulate into a different reading position in the SVG document.
    const rect = node.getBoundingClientRect();
    copy.style.height = `${rect.height}px`;
    if (!rect.height || rect.bottom <= viewport.top || rect.top >= viewport.bottom) return true;
  }
  return false;
}

function scrollContents(node, copy) {
  // Scroll offsets aren't markup. Move contents inside the original clip,
  // including raw text inside independently scrolled command output.
  const x = node.scrollLeft,
    y = node.scrollTop;
  if (x || y) {
    if (!copy.childElementCount) {
      const block = copy.ownerDocument.createElement("div");
      block.append(...copy.childNodes);
      copy.append(block);
    }
    for (const child of copy.children) child.style.translate = `${-x}px ${-y}px`;
  }
}

// A still of the workstation, not of the surrounding world. Take every DOM
// measurement before yielding: the desk can be put away during image decode.
function still(doc, node, viewport) {
  const copy = doc.importNode(node, false);
  if (node.nodeType !== Node.ELEMENT_NODE) return copy;
  if (node instanceof HTMLImageElement) {
    picture(node, copy, viewport);
    return copy;
  }
  if (surface(node, copy)) return copy;
  if (node.matches(".dk-scroll")) viewport = node.getBoundingClientRect();
  if (outsidePage(node, copy, viewport)) return copy;
  for (const child of node.childNodes) {
    if (
      child.matches?.(
        ".os-menu-list, .private-surface, details:not([open]) > pre, script, style, link, iframe, object, embed, source",
      )
    )
      continue;
    copy.append(still(doc, child, viewport));
  }
  scrollContents(node, copy);
  return copy;
}

export async function capture(root, background) {
  const width = root.clientWidth,
    height = root.clientHeight;
  if (!width || !height) throw new Error("Desk isn't visible");
  if (!window.SVGForeignObjectElement) throw new Error("Desk capture unsupported");
  // Draw the full-bleed wallpaper separately. No PNG round trip, and WebKit
  // needn't finish decoding a nested image before painting its first frame.
  const canvas = document.createElement("canvas");
  canvas.width = 1280;
  canvas.height = 720;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(background, 0, 0, canvas.width, canvas.height);
  // Import into an inert document: even a detached img cloned in the live
  // page can start a request. Preserve the kit's scoped sheets and theme,
  // but don't pay for the whole component library on a plain desktop.
  const doc = document.implementation.createHTMLDocument();
  const html = doc.importNode(document.documentElement, false);
  const body = doc.importNode(document.body, false);
  body.append(still(doc, root));
  const rich = body.querySelector("[data-apple-pi-part]:not(:empty)");
  const style = doc.createElement("style");
  style.textContent =
    Array.from(document.querySelectorAll("style"), (s) => {
      const css = s.textContent;
      if (!rich && css.startsWith("@scope ([data-apple-pi-part])")) return "";
      // The SVG is :root in the image, not the original html element.
      return css.replaceAll(":root", "html");
    }).join("\n") +
    `\nhtml{font-size:${getComputedStyle(document.documentElement).fontSize};opacity:1!important}\nhtml,body,#desk,.os-wall{background:transparent!important}#desk{opacity:1!important}\n*{animation:none!important;transition:none!important}`;
  html.append(style, body);
  // Size the SVG at the live CSS viewport (media queries, vw/vh) and
  // stretch only at draw time. A blob URL would taint foreignObject in Chrome.
  // Terminal output can contain raw escape characters, which XML rejects.
  const markup = new XMLSerializer()
    .serializeToString(html)
    .toWellFormed()
    .replace(/[^\t\n\r\u0020-\uFFFD\u{10000}-\u{10FFFF}]/gu, "�");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await image.decode();
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  // Fail here rather than pass an empty or origin-unclean texture to WebGL.
  if (!ctx.getImageData(640, 360, 1, 1).data[3]) throw new Error("Desk capture unsupported");
  return canvas;
}
