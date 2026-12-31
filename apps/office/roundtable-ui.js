export function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
}
export function btn(label, fn, cls) {
  const button = el("button", cls ? `rt-btn ${cls}` : "rt-btn", label);
  button.type = "button";
  button.onclick = fn;
  return button;
}
