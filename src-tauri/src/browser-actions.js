// Function body for WKWebView.callAsyncJavaScript in a named, isolated content
// world. Native supplies `command` as data, including its own grant identifier.
class CommandError extends Error {}
function fail(message) {
  throw new CommandError(message);
}
function string(value) {
  if (typeof value !== "string" || value.length > 64000) fail("Expected a string up to 64000 characters.");
  return value;
}
function pixel(value) {
  if (!Number.isFinite(value) || Math.abs(value) > 100000) fail("Expected a pixel coordinate or delta.");
  return value;
}
function offset(value = 0) {
  if (!Number.isSafeInteger(value) || value < 0) fail("Expected a nonnegative integer offset.");
  return value;
}

// Never put refs in attributes visible to the page. Keep a bounded set of
// actual nodes (not selectors or ordinals); never recycle an evicted ID.
function references(grant) {
  if (!string(grant)) fail("Missing browser grant.");
  const key = Symbol.for("apple-pi.browser.refs");
  let state = globalThis[key];
  if (state?.document !== document || state.grant !== grant) {
    const suffix = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(16)).join("");
    state = globalThis[key] = { document, grant, suffix, next: 1, ids: new WeakMap(), nodes: new Map() };
  }
  return {
    remember(node) {
      let ref = state.ids.get(node);
      if (!ref) {
        ref = `@${state.next++}-${state.suffix}`;
        state.ids.set(node, ref);
      }
      state.nodes.delete(ref);
      state.nodes.set(ref, node);
      if (state.nodes.size > 5000) state.nodes.delete(state.nodes.keys().next().value);
      return ref;
    },
    resolve(ref) {
      const node = state.nodes.get(string(ref));
      if (!node?.isConnected || node.getRootNode() !== document) fail("Invalid or stale ref; snapshot this tab again.");
      return node;
    },
  };
}

const controls = new Set(
  "button checkbox combobox link listbox menuitem menuitemcheckbox menuitemradio option radio scrollbar searchbox slider spinbutton switch tab textbox treeitem".split(
    " ",
  ),
);
const named = "button,a[href],h1,h2,h3,h4,h5,h6,summary,option,[role=button],[role=link],[role=heading]";
const edits = "input,textarea,[contenteditable]:not([contenteditable=false]),[role=textbox],[role=searchbox]";
function roleOf(el) {
  const explicit = el.getAttribute("role")?.split(/\s+/)[0];
  if (/^[a-z]{1,64}$/.test(explicit ?? "")) return explicit;
  switch (el.localName) {
    case "input":
      if (["button", "submit", "reset", "image", "file", "color"].includes(el.type)) return "button";
      if (["checkbox", "radio"].includes(el.type)) return el.type;
      return { range: "slider", search: "searchbox", number: "spinbutton" }[el.type] ?? "textbox";
    case "select":
      return el.multiple || el.size > 1 ? "listbox" : "combobox";
    case "textarea":
      return "textbox";
    case "summary":
    case "button":
      return "button";
    case "a":
      return el.hasAttribute("href") ? "link" : "generic";
    case "img":
    case "option":
    case "main":
    case "article":
    case "dialog":
      return el.localName;
    case "nav":
      return "navigation";
    default:
      return el.isContentEditable ? "textbox" : /^h[1-6]$/.test(el.localName) ? "heading" : "generic";
  }
}
function visible(el) {
  return (
    !el.matches("script,style,template,noscript,[inert],[aria-hidden=true],input[type=hidden]") &&
    getComputedStyle(el).display !== "none"
  );
}
// Never use a field's value or editable descendants as its accessible name,
// including when a label wraps the field or another control refers to it.
function labelText(root) {
  if (!root || root.closest(edits)) return "";
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = "";
  while (walker.nextNode() && text.length <= 512) {
    const node = walker.currentNode;
    if (!node.parentElement.closest(`${edits},script,style`)) text += node.data.slice(0, 513) + " ";
  }
  return text.trim();
}
function nameOf(el) {
  const ids = el.getAttribute("aria-labelledby")?.trim().split(/\s+/, 16) ?? [];
  return (
    ids
      .map((id) => labelText(document.getElementById(id)))
      .join(" ")
      .trim() ||
    el.getAttribute("aria-label") ||
    labelText(el.labels?.[0]) ||
    el.getAttribute("alt") ||
    (el.matches(named) ? labelText(el) : "") ||
    el.getAttribute("placeholder") ||
    el.getAttribute("title") ||
    ""
  );
}
function flags(el) {
  const values = [];
  if (el.matches(":disabled")) values.push("disabled=true");
  if (el === document.activeElement) values.push("focused=true");
  if (el.matches("input[type=checkbox],input[type=radio]")) values.push(`checked=${el.checked}`);
  if (el.matches("option")) values.push(`selected=${el.selected}`);
  if (el.matches("[required]")) values.push("required=true");
  if (el.matches("[readonly]")) values.push("readonly=true");
  for (const key of ["checked", "disabled", "expanded", "pressed", "readonly", "required", "selected", "invalid"]) {
    const value = el.getAttribute(`aria-${key}`);
    if (["true", "false", "mixed"].includes(value)) values.push(`${key}=${value}`);
  }
  return values.join(" ");
}
function quote(text) {
  return JSON.stringify(text.length > 512 ? text.slice(0, 512) + "…" : text);
}
function* describe(interactive, start) {
  // Count skipped rows, but don't resolve their labels or serialize their state.
  let index = 0;
  if (!interactive && index++ >= start) yield [null, `RootWebArea ${quote(document.title)}`];
  if (!document.body || !visible(document.body)) return;
  const mask = interactive ? NodeFilter.SHOW_ELEMENT : NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT;
  const walker = document.createTreeWalker(document.body, mask, {
    acceptNode(node) {
      if (node.nodeType === Node.TEXT_NODE) return NodeFilter.FILTER_ACCEPT;
      // Editable descendants never contribute rows, even when nested deeply.
      return !node.parentElement.closest(edits) && visible(node) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    },
  });
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (el.nodeType === Node.TEXT_NODE) {
      if (
        el.data.trim() &&
        !el.parentElement.closest(`${named},${edits}`) &&
        getComputedStyle(el.parentElement).visibility === "visible" &&
        index++ >= start
      )
        yield [null, `StaticText ${quote(el.data.trim())}`];
      continue;
    }
    if (getComputedStyle(el).visibility !== "visible") continue;
    const role = roleOf(el);
    if (!controls.has(role) && el.tabIndex < 0 && (interactive || role === "generic")) continue;
    if (index++ < start) continue;
    yield [el, `${role} ${quote(nameOf(el))} ${flags(el)}`.trimEnd()];
  }
}
function snapshot(refs, interactive, start) {
  const lines = [],
    encoder = new TextEncoder();
  let bytes = 0;
  for (const [node, description] of describe(interactive, start)) {
    const line = node ? `${refs.remember(node)} ${description}` : description;
    bytes += encoder.encode(line).length + 1;
    if (lines.length >= 500 || bytes > 32000) {
      const nextOffset = start + lines.length;
      return { text: lines.join("\n") + `\n… more: snapshot ${interactive ? "-i " : ""}${nextOffset}`, nextOffset };
    }
    lines.push(line);
  }
  return { text: lines.join("\n") };
}
function get(el, field) {
  if (
    el.matches("input[type=password],input[type=hidden],input[type=file]") ||
    /\b(?:current-password|new-password|one-time-code|cc-number|cc-csc)\b/i.test(el.getAttribute("autocomplete") ?? "")
  )
    fail("Cannot read password, file, hidden or sensitive autofill fields.");
  const value =
    field === "text" ? (el.innerText ?? el.textContent) : field === "value" ? el.value : el.getAttribute(field);
  return { value: typeof value === "string" ? value.slice(0, 10000) : null };
}

function editable(el) {
  return (
    el.isContentEditable ||
    el.localName === "textarea" ||
    (el.localName === "input" && ["text", "search", "url", "email", "tel", "password"].includes(el.type))
  );
}
function insert(el, text, replace) {
  if (!el || !editable(el)) fail("Expected an editable text field.");
  if (el.matches(":disabled,[aria-disabled=true]") || el.readOnly) fail("Field is disabled or read-only.");
  if (replace) {
    el.focus();
    if (el.isContentEditable) getSelection().selectAllChildren(el);
    else el.select();
  }
  // Use WebKit's editing path for undo, selection and input events. A focus
  // handler can redirect focus, so recheck before inserting any text.
  if (document.activeElement !== el || !document.execCommand("insertText", false, text)) fail("Could not edit field.");
}
function select(el, value) {
  if (el.localName !== "select" || el.matches(":disabled")) fail("Expected an enabled select.");
  const option = Array.from(el.options).find((o) => o.value === value && !o.matches(":disabled"));
  if (!option) fail("No enabled option with that value.");
  el.selectedIndex = option.index;
  for (const type of ["input", "change"]) el.dispatchEvent(new Event(type, { bubbles: true }));
}
function target(refs) {
  if (command.ref === undefined) {
    const x = pixel(command.x),
      y = pixel(command.y);
    const el = document.elementFromPoint(x, y);
    if (!el) fail("Expected a point inside the viewport.");
    return { el, x, y };
  }
  const node = refs.resolve(command.ref);
  node.scrollIntoView({ block: "center", inline: "center", behavior: "instant" });
  for (const rect of node.getClientRects()) {
    const x = (Math.max(0, rect.left) + Math.min(innerWidth, rect.right)) / 2;
    const y = (Math.max(0, rect.top) + Math.min(innerHeight, rect.bottom)) / 2;
    const el = document.elementFromPoint(x, y);
    if (rect.width && rect.height && el && node.contains(el)) return { el, x, y };
  }
  fail("Element is hidden or covered; inspect the page again.");
}
// Synthetic events can run page handlers and activate HTML controls, not move
// the system cursor, establish CSS :hover or generate trusted hardware input.
function pointer(refs) {
  const { el, x, y } = target(refs);
  if (el.closest(":disabled,[aria-disabled=true]")) fail("Control is disabled.");
  const mouse = (type, buttons = 0) =>
    el.dispatchEvent(
      new MouseEvent(type, {
        view: window,
        bubbles: type !== "mouseenter",
        composed: true,
        cancelable: true,
        clientX: x,
        clientY: y,
        buttons,
      }),
    );
  mouse("mouseover");
  mouse("mouseenter");
  mouse("mousemove");
  if (command.action === "click") {
    if (!el.isConnected) fail("Stale target; snapshot again.");
    if (mouse("mousedown", 1)) el.closest("button,input,a[href],textarea,select,[tabindex],[contenteditable]")?.focus();
    mouse("mouseup");
    if (el.isConnected) mouse("click");
  }
}
function scroll(dy, dx = 0) {
  const x = innerWidth / 2,
    y = innerHeight / 2;
  let el = document.elementFromPoint(x, y);
  if (
    !el?.dispatchEvent(
      new WheelEvent("wheel", { clientX: x, clientY: y, deltaY: dy, deltaX: dx, bubbles: true, cancelable: true }),
    )
  )
    return;
  for (; el; el = el.parentElement) {
    const css = getComputedStyle(el);
    if (!["auto", "scroll"].includes(dy ? css.overflowY : css.overflowX)) continue;
    const top = el.scrollTop,
      left = el.scrollLeft;
    el.scrollBy({ top: dy, left: dx, behavior: "instant" });
    if (top !== el.scrollTop || left !== el.scrollLeft) return;
  }
  window.scrollBy({ top: dy, left: dx, behavior: "instant" });
}
function tab(el, shift) {
  const items = Array.from(
    document.querySelectorAll("a[href],button,input,textarea,select,[contenteditable],[tabindex],summary"),
  ).filter(
    (node) =>
      node.tabIndex >= 0 &&
      !node.matches(":disabled") &&
      !node.closest("[inert]") &&
      node.getClientRects().length &&
      getComputedStyle(node).visibility === "visible",
  );
  if (!items.length) return;
  const current = items.indexOf(el);
  const start = current < 0 && shift ? 0 : current;
  items[(start + (shift ? -1 : 1) + items.length) % items.length].focus();
}
function defaultKey(el, code, shift) {
  if (code === "Tab") return tab(el, shift);
  if (code === "Escape") return el.closest("dialog[open]")?.close();
  if (el.localName === "select" && ["ArrowUp", "ArrowDown", "Home", "End"].includes(code)) {
    const options = Array.from(el.options).filter((option) => !option.matches(":disabled"));
    const current = options.indexOf(el.options[el.selectedIndex]);
    const next =
      code === "Home"
        ? options[0]
        : code === "End"
          ? options.at(-1)
          : options[current + (code === "ArrowDown" ? 1 : -1)];
    if (next && next.index !== el.selectedIndex) select(el, next.value);
    return;
  }
  if (editable(el)) {
    if (code === "Space") return insert(el, " ", false);
    if (code === "Enter") {
      if (el.localName === "input") return el.form?.requestSubmit();
      return insert(el, "\n", false);
    }
    if (code === "Backspace" || code === "Delete")
      return document.execCommand(code === "Delete" ? "forwardDelete" : "delete");
    const motion = {
      ArrowLeft: ["left", "character"],
      ArrowRight: ["right", "character"],
      ArrowUp: ["backward", "line"],
      ArrowDown: ["forward", "line"],
      Home: ["backward", "lineboundary"],
      End: ["forward", "lineboundary"],
    }[code];
    if (motion) return getSelection().modify(shift ? "extend" : "move", ...motion);
  }
  if (
    (code === "Enter" && el.matches("a[href],button,input,summary,[role=button]")) ||
    (code === "Space" && el.matches("button,input,summary,[role=button]"))
  )
    return el.click();
  if (code === "Home" || code === "End")
    return window.scrollTo(0, code === "Home" ? 0 : document.documentElement.scrollHeight);
  const dy = {
    PageDown: innerHeight,
    PageUp: -innerHeight,
    Space: shift ? -innerHeight : innerHeight,
    ArrowDown: 40,
    ArrowUp: -40,
  }[code];
  if (dy) scroll(dy);
  if (code === "ArrowLeft" || code === "ArrowRight") scroll(0, code === "ArrowLeft" ? -40 : 40);
}
function press(key) {
  const shiftKey = key.startsWith("Shift+"),
    code = shiftKey ? key.slice(6) : key;
  const keys =
    "Backspace Tab Enter Escape Space PageUp PageDown End Home ArrowLeft ArrowUp ArrowRight ArrowDown Delete".split(
      " ",
    );
  if (!keys.includes(code)) fail(`Expected [Shift+]${keys.join("|")}`);
  const el = document.activeElement ?? document.body;
  const event = (type) =>
    new KeyboardEvent(type, {
      key: code === "Space" ? " " : code,
      code,
      shiftKey,
      bubbles: true,
      cancelable: true,
      composed: true,
    });
  if (el.dispatchEvent(event("keydown")) && el === document.activeElement) defaultKey(el, code, shiftKey);
  (document.activeElement ?? el).dispatchEvent(event("keyup"));
}

try {
  const refs = references(command.grant);
  switch (command.action) {
    case "snapshot":
      return snapshot(refs, command.interactive === true, offset(command.offset));
    case "text": {
      const start = offset(command.offset),
        end = start + 10000,
        text = document.body?.innerText ?? "";
      return { text: text.slice(start, end), ...(end < text.length ? { nextOffset: end } : {}) };
    }
    case "get":
      return get(refs.resolve(command.ref), string(command.field));
    case "fill":
      insert(refs.resolve(command.ref), string(command.text), true);
      break;
    case "type":
      insert(document.activeElement, string(command.text), false);
      break;
    case "select":
      select(refs.resolve(command.ref), string(command.value));
      break;
    case "hover":
    case "click":
      pointer(refs);
      break;
    case "scroll":
      scroll(pixel(command.dy), pixel(command.dx ?? 0));
      break;
    case "press":
      press(string(command.key));
      break;
    default:
      fail("Unknown browser action.");
  }
  return {};
} catch (error) {
  return { error: error instanceof CommandError ? error.message : "Page action failed; inspect the page again." };
}
