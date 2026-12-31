export function el(tag, cls, text) {
  const element = document.createElement(tag);
  if (cls) element.className = cls;
  if (text != null) element.textContent = text;
  return element;
}

export function btn(label, fn, cls) {
  const button = el("button", cls ? `th-btn ${cls}` : "th-btn", label);
  button.type = "button";
  button.onclick = fn;
  return button;
}
