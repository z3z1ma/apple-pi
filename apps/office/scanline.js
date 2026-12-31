function surface(node, copy) {
  if (node.matches("textarea,input")) {
    copy.removeAttribute("value");
    copy.value = "";
    return true;
  }
  if (node.hidden || node.matches(".os-wall")) return true;
  if (node instanceof HTMLCanvasElement) {
    // cloneNode doesn't copy the bitmap. Keep the canvas box and its CSS.
    copy.style.backgroundImage = `url(${node.toDataURL("image/jpeg", 0.94)})`;
    copy.style.backgroundSize = getComputedStyle(node).objectFit === "cover" ? "cover" : "100% 100%";
    copy.style.backgroundPosition = "center";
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
      const block = document.createElement("div");
      block.append(...copy.childNodes);
      copy.append(block);
    }
    for (const child of copy.children) child.style.translate = `${-x}px ${-y}px`;
  }
}

// A still of the workstation, not of the surrounding world. Take every DOM
// measurement before yielding: the desk can be put away during image decode.
function still(node, viewport) {
  const copy = node.cloneNode(false);
  if (node.nodeType !== Node.ELEMENT_NODE) return copy;
  if (surface(node, copy)) return copy;
  if (node.matches(".dk-scroll")) viewport = node.getBoundingClientRect();
  if (outsidePage(node, copy, viewport)) return copy;
  for (const child of node.childNodes) {
    if (child.matches?.(".os-menu-list, details:not([open]) > pre")) continue;
    copy.append(still(child, viewport));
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
  const body = document.body.cloneNode(false);
  const style = document.createElement("style");
  style.textContent =
    Array.from(document.querySelectorAll("style"), (s) => s.textContent).join("\n") +
    `\n:root {font-size:${getComputedStyle(document.documentElement).fontSize}}\n:root,body,#desk,.os-wall{background:transparent!important}#desk{opacity:1!important}\n*{animation:none!important;transition:none!important}`;
  body.append(style, still(root));
  // Size the SVG at the live CSS viewport (media queries, vw/vh) and
  // stretch only at draw time. A blob URL would taint foreignObject in Chrome.
  // Terminal output can contain raw escape characters, which XML rejects.
  const markup = new XMLSerializer()
    .serializeToString(body)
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
