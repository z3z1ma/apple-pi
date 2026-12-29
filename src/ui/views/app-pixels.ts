// Also serialized into the opaque frame by kit.ts. No shell DOM or app markup
// crosses that boundary. Rasterize an inert copy, never replay app scripts.
export async function appPixels(root: HTMLElement, maxWidth: number) {
  const page = root === document.documentElement;
  const width = root.clientWidth;
  const height = page ? root.clientHeight : root.parentElement!.clientHeight;
  function unavailable() {
    return document.hidden || width < 180 || height < 80 || document.querySelector("dialog[open]");
  }
  if (unavailable()) return;
  if (root.querySelector("input[type=password], [aria-busy=true]") || root.querySelectorAll("*").length > 10000) return;
  const doc = document.implementation.createHTMLDocument();
  const copy = doc.importNode(root, true);
  if (page) doc.replaceChild(copy, doc.documentElement);
  else {
    doc.documentElement.dataset.theme = document.documentElement.dataset.theme ?? "";
    doc.documentElement.dataset.palette = document.documentElement.dataset.palette ?? "";
    doc.body.className = "view-page app-page";
    doc.body.append(copy);
  }
  doc
    .querySelectorAll("script,style,link,meta,iframe,object,embed,video,audio,template")
    .forEach((node) => node.remove());
  doc.querySelectorAll("input,textarea,select,[contenteditable]").forEach((node) => {
    node.removeAttribute("value");
    node.replaceChildren();
  });
  let budget = 2000000;
  const canvases = root.querySelectorAll("canvas");
  doc.querySelectorAll("canvas").forEach((node, i) => {
    const source = canvases[i];
    if (!source || (budget -= source.width * source.height) < 0) return;
    const image = doc.createElement("img");
    image.src = source.toDataURL();
    image.style.cssText = `display:${getComputedStyle(source).display};width:${source.clientWidth}px;height:${source.clientHeight}px`;
    node.replaceWith(image);
  });
  function colorScheme() {
    const scheme = getComputedStyle(root).colorScheme;
    if (scheme === "dark" || scheme === "light") return scheme;
    return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  const style = doc.createElement("style");
  const sheets = Array.from(document.styleSheets).filter((s) => !s.disabled);
  style.textContent =
    sheets
      .flatMap((s) => Array.from(s.cssRules, (r) => r.cssText))
      .join("\n")
      .replaceAll(":root", "html") +
    `\nhtml{width:${width}px;height:${height}px;overflow:hidden;color-scheme:${colorScheme()}!important}*{animation:none!important;transition:none!important}`;
  doc.head.append(style);
  const markup = new XMLSerializer().serializeToString(doc.documentElement);
  if (markup.length > 3000000) return;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><foreignObject width="100%" height="100%">${markup}</foreignObject></svg>`;
  const image = new Image();
  image.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg);
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = Math.min(maxWidth, width);
  canvas.height = Math.min(Math.round(canvas.width / 1.7), Math.round((height * canvas.width) / width));
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = getComputedStyle(root).backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, (height * canvas.width) / width);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}
