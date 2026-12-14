import type { ChromePage } from "./browser-chrome.ts";
import { documentIdentity, offset, snapshot } from "./browser-agent-snapshot.ts";

type Body = Record<string, unknown>;
function string(value: unknown) {
  if (typeof value !== "string" || value.length > 64_000) throw new Error("Expected a string up to 64000 characters.");
  return value;
}
function pixel(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > 100_000)
    throw new Error("Expected a pixel coordinate or delta.");
  return value;
}

// Fixed functions only, invoked in an isolated world. Page properties and event
// handlers can't replace the methods used for reads. Arguments travel as data.
const operations = new Map([
  [
    "get",
    `function(field){
   if (this.localName==='input' && this.type==='password') throw Error('Cannot read password fields');
   const result = field==='text' ? this.innerText ?? this.textContent : field==='value' ? this.value : this.getAttribute(field);
   return {value: typeof result==='string' ? result.slice(0,10000) : null};
 }`,
  ],
  [
    "fill",
    `function(){
   if(this.matches(':disabled') || this.readOnly) throw Error('Field is disabled or read-only');
   if(this.isContentEditable){
     this.focus(); const range=document.createRange(); range.selectNodeContents(this);
     const selection=getSelection(); selection.removeAllRanges(); selection.addRange(range);
   } else {
     if(!(this.localName==='textarea' || (this.localName==='input' && ['text','password','search','url','tel','email'].includes(this.type)))) throw Error('Expected an editable text field');
     this.focus(); this.select();
   }
   if(!this.matches(':focus')) throw Error('Could not focus field');
 }`,
  ],
  [
    "select",
    `function(value){
   if(this.localName!=='select' || this.matches(':disabled')) throw Error('Expected an enabled select');
   const option=Array.from(this.options).find(o=>o.value===value && !o.matches(':disabled'));
   if(!option) throw Error('No enabled option with that value');
   this.selectedIndex=option.index;
   for(const type of ['input','change']) this.dispatchEvent(new Event(type,{bubbles:true}));
 }`,
  ],
  [
    "point",
    `function(){
   if(this.matches(':disabled,[aria-disabled=true]')) throw Error('Control is disabled');
   this.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
   for(const rect of this.getClientRects()){
     const x=(Math.max(0,rect.left)+Math.min(innerWidth,rect.right))/2;
     const y=(Math.max(0,rect.top)+Math.min(innerHeight,rect.bottom))/2;
     const hit=this.getRootNode().elementFromPoint(x,y);
     if(rect.width && rect.height && hit && this.contains(hit)) return {x,y};
   }
   throw Error('Element is hidden or covered; inspect the page again');
 }`,
  ],
]);

function unwrap(response: Record<string, any>) {
  if (response.exceptionDetails)
    throw new Error(
      response.exceptionDetails.exception?.description?.split("\n")[0] ?? "Page changed; snapshot again.",
    );
  return response.result.value;
}

async function isolated(page: ChromePage, frameId: string) {
  const { executionContextId } = await page.send("Page.createIsolatedWorld", {
    frameId,
    worldName: "apple-pi-browser",
  });
  return executionContextId;
}

async function element(page: ChromePage, ref: unknown, operation: string, arg = "") {
  const { frameId, suffix } = await documentIdentity(page);
  const match = /^@(\d+)-([\da-f]+)$/.exec(string(ref));
  if (!match || suffix !== match[2]) throw new Error("Invalid or stale ref; snapshot this tab again.");
  const executionContextId = await isolated(page, frameId);
  const resolved = await page
    .send("DOM.resolveNode", { backendNodeId: Number(match[1]), executionContextId })
    .catch(() => {
      throw new Error("Stale ref; snapshot again.");
    });
  const objectId = resolved.object.objectId;
  try {
    return unwrap(
      await page.send("Runtime.callFunctionOn", {
        objectId,
        arguments: [{ value: arg }],
        returnByValue: true,
        functionDeclaration: `function(arg){if(!this.isConnected || this.nodeType!==1) throw Error('Stale or non-element ref; snapshot again'); return (${operations.get(operation)}).call(this,arg)}`,
      }),
    );
  } finally {
    await page.send("Runtime.releaseObject", { objectId }).catch(() => {});
  }
}

async function text(page: ChromePage, start: number) {
  const { frameId } = await documentIdentity(page);
  const contextId = await isolated(page, frameId);
  return unwrap(
    await page.send("Runtime.evaluate", {
      contextId,
      returnByValue: true,
      expression: `(()=>{const s=document.body?.innerText ?? '';const end=${start}+10000;return {text:s.slice(${start},end),nextOffset:end<s.length?end:undefined}})()`,
    }),
  );
}

async function pointer(page: ChromePage, body: Body) {
  const point =
    body.ref === undefined ? { x: pixel(body.x), y: pixel(body.y) } : await element(page, body.ref, "point");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
  if (body.action === "click") {
    const click = { ...point, button: "left", clickCount: 1 };
    await page.send("Input.dispatchMouseEvent", { type: "mousePressed", ...click, buttons: 1 });
    await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...click });
  }
  return {};
}

const keyCodes = new Map(
  Object.entries({
    Backspace: 8,
    Tab: 9,
    Enter: 13,
    Escape: 27,
    Space: 32,
    PageUp: 33,
    PageDown: 34,
    End: 35,
    Home: 36,
    ArrowLeft: 37,
    ArrowUp: 38,
    ArrowRight: 39,
    ArrowDown: 40,
    Delete: 46,
  }),
);
async function press(page: ChromePage, code: string) {
  const shift = code.startsWith("Shift+");
  const name = shift ? code.slice(6) : code;
  const windowsVirtualKeyCode = keyCodes.get(name);
  if (!windowsVirtualKeyCode) throw new Error(`Expected [Shift+]${[...keyCodes.keys()].join("|")}`);
  const key = name === "Space" ? " " : name;
  const params = { code: name, key, windowsVirtualKeyCode, modifiers: shift ? 8 : 0 };
  const text = name === "Enter" ? "\r" : name === "Space" ? " " : "";
  await page.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", ...params, text });
  await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...params });
  return {};
}

async function input(page: ChromePage, body: Body) {
  switch (body.action) {
    case "press":
      return press(page, string(body.key));
    case "scroll": {
      const { cssVisualViewport: v } = await page.send("Page.getLayoutMetrics");
      return page.send("Input.dispatchMouseEvent", {
        type: "mouseWheel",
        x: v.clientWidth / 2,
        y: v.clientHeight / 2,
        deltaY: pixel(body.dy),
        deltaX: pixel(body.dx ?? 0),
      });
    }
    case "fill":
    case "type": {
      const text = string(body.text);
      if (body.action === "fill") await element(page, body.ref, "fill");
      return page.send("Input.insertText", { text });
    }
    case "select":
      await element(page, body.ref, "select", string(body.value));
      return {};
    case "click":
    case "hover":
      return pointer(page, body);
    default:
      throw new Error("Unknown browser action.");
  }
}

export async function browserAgent(page: ChromePage, body: Body): Promise<unknown> {
  switch (body.action) {
    case "snapshot":
      return snapshot(page, body.interactive === true, offset(body.offset));
    case "screenshot":
      return page.send("Page.captureScreenshot", { format: "png" });
    case "get":
      return element(page, body.ref, "get", string(body.field));
    case "text":
      return text(page, offset(body.offset));
    default:
      return input(page, body);
  }
}
