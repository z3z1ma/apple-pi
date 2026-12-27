// What every agent-made HTML page gets in its head: the interface tokens as CSS variables, quiet styles for plain
// elements that any style of the page overrides, and `applePi` over the page's one message channel to the host,
// which also carries the page's uncaught errors out with their line and column in the agent's file.

// Keep even the opt-in helpers at zero specificity. Rows and stacks own the spacing
// between their children; plain prose elsewhere retains its paragraph margins.
const style = `
:where(:root){background:var(--bg);color:var(--fg);font:400 var(--sans)/1.5 var(--f-sans);-webkit-font-smoothing:antialiased;accent-color:var(--ink)}
:where(body){margin:var(--s4)}
:where(h1,h2,h3,h4){margin:var(--s4) 0 var(--s2);font-weight:600;line-height:1.25;letter-spacing:-0.01em}
:where(h1){font-size:var(--display);letter-spacing:-0.02em}:where(h2){font-size:var(--sans-l)}:where(h3,h4){font-size:var(--sans)}
:where(p,ul,ol,dl,table,pre,blockquote){margin:0 0 var(--s3)}
:where(ul,ol){padding-left:var(--s4)}
:where(a){color:var(--fg);text-decoration:underline;text-decoration-color:var(--line-2);text-underline-offset:3px}
:where(a:hover){text-decoration-color:currentColor}
:where(small,figcaption,caption){font:400 var(--mono-s)/1.4 var(--f-mono);color:var(--fg-3)}
:where(code,kbd,samp,pre){font-family:var(--f-mono);font-size:var(--mono)}
:where(pre){padding:var(--s2) var(--s3);background:var(--bg-2);overflow:auto;line-height:1.55}
:where(blockquote){margin-left:0;padding-left:var(--s3);border-left:1px solid var(--line-2);color:var(--fg-2)}
:where(hr){border:0;border-top:1px solid var(--line);margin:var(--s4) 0}
:where(table){border-collapse:collapse;font:400 var(--mono-s)/1.4 var(--f-mono);font-variant-numeric:tabular-nums}
:where(th,td){padding:var(--s1) var(--s5) var(--s1) 0;border-bottom:1px solid var(--line);text-align:left;vertical-align:baseline}
:where(th){font-weight:500;color:var(--fg-3)}
:where(button,input,select,textarea){box-sizing:border-box;font:400 var(--sans)/1.3 var(--f-sans);color:var(--fg);border-radius:0}
:where(button){height:28px;padding:0 10px;border:1px solid var(--line-2);background:var(--bg);font-weight:500}
:where(button:hover){background:var(--bg-3)}:where(button:active){background:var(--line)}
:where(input:not([type=checkbox],[type=radio]),select,textarea){padding:var(--s1) var(--s2);border:1px solid var(--line-2);background:var(--bg)}
:where(input:not([type=checkbox],[type=radio]),select){height:28px}
:where(button:enabled,summary){cursor:pointer}
:where(input:hover,select:hover,textarea:hover){border-color:var(--fg-3)}
:where(:focus-visible){outline:2px solid var(--ink);outline-offset:1px}
:where(:disabled){opacity:.4}
:where(.pi-stack:not([hidden])){display:grid;grid-template-columns:minmax(0,1fr);gap:var(--s3);align-content:start}
:where(.pi-row:not([hidden])){display:flex;flex-wrap:wrap;align-items:center;gap:var(--s2)}
:where(:is(.pi-stack,.pi-row)>*){margin-block:0;min-width:0;overflow-wrap:anywhere}
:where(:is(.pi-stack,.pi-row)>button){height:auto;min-height:28px}
:where(.pi-label){font:500 var(--mono-s)/1.3 var(--f-mono);letter-spacing:.06em;text-transform:uppercase;color:var(--fg-3)}
:where(.pi-value){font:600 var(--display)/1.15 var(--f-sans);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
:where(.pi-muted){color:var(--fg-2)}
:where(button.pi-primary){background:var(--ink);color:var(--on-ink);border-color:var(--ink);border-radius:6px}
:where(button.pi-primary:enabled:hover){background:color-mix(in srgb,var(--ink) 94%,var(--bg))}
:where(button.pi-primary:enabled:active){background:color-mix(in srgb,var(--ink) 90%,var(--bg))}
:where(svg.pi-svg:not([fill])){fill:currentColor}
::selection{background:color-mix(in srgb,var(--ink) 18%,transparent)}`;

// applePi asks the host by id and gets one answer per id; a propose is answered when the human commits, removes or the
// host refuses the act. render loads the host's components into this frame on its first call, from the host page.
const script = (view: string) => `window.applePi=(()=>{let n=0,kit;const asked=new Map(),changed=[],parts=[];
const post=(m)=>parent.postMessage(m,"*");
const ask=(m)=>new Promise((ok,no)=>{const id="applePi:"+n++;asked.set(id,[ok,no]);post({...m,id})});
const failed=(message)=>post({type:"apple-pi:error",message:String(message)});
addEventListener("error",(e)=>failed(e.lineno?e.message+" (line "+(e.lineno-1)+", column "+e.colno+")":e.message));
addEventListener("unhandledrejection",(e)=>failed("unhandled rejection: "+(e.reason instanceof Error?e.reason.message:String(e.reason))));

const dark=matchMedia("(prefers-color-scheme: dark)");
dark.addEventListener("change",()=>{if(meta.content==="light dark")changed.forEach((fn)=>fn())});
addEventListener("message",({source,data})=>{if(source!==parent||!data)return;
if(data.type==="apple-pi:scheme"&&applyTheme(data))changed.forEach((fn)=>fn());
if(data.type==="apple-pi:changed")changed.forEach((fn)=>fn());
if(data.type==="apple-pi:rows"&&asked.has(data.id)){const[ok,no]=asked.get(data.id);asked.delete(data.id);
data.error?no(new Error(data.error)):ok(data.rows.map((row)=>Object.fromEntries(data.columns.map((c,i)=>[c,row[i]]))))}
if(data.type==="apple-pi:value"&&asked.has(data.id)){const[ok,no]=asked.get(data.id);asked.delete(data.id);"error"in data?no(new Error(data.error)):ok(data.value)}});
const render=(node,spec)=>{if(window.applePiKit)return applePiKit.render(node,spec);parts.push([node,spec]);
kit??=ask({type:"apple-pi:kit"}).then(({js,css})=>{const style=document.createElement("style");style.textContent="@scope ([data-apple-pi-part]) {"+css+"}";document.head.prepend(style);
const code=document.createElement("script");code.textContent=js;document.head.append(code);applePiKit.ask=ask;parts.splice(0).forEach(([node,spec])=>applePiKit.render(node,spec))})};
return{view:${view},get theme(){const scheme=meta.content;return scheme==="light"||scheme==="dark"?scheme:dark.matches?"dark":"light"},
sql:(sql,params=[])=>new Promise((ok,no)=>{const id="applePi:"+n++;asked.set(id,[ok,no]);post({type:"apple-pi:sql",id,sql,params})}),
file:(path,as)=>ask({type:"apple-pi:read",source:{file:path,as}}),files:(glob,as)=>ask({type:"apple-pi:read",source:{files:glob,as}}),run:(command,args=[],input)=>ask({type:"apple-pi:read",source:{run:command,args,input}}),
state:()=>ask({type:"apple-pi:state"}),acts:()=>ask({type:"apple-pi:acts"}),
onChange:(fn)=>{let busy,again;changed.push(async()=>{if(busy)return void(again=true);busy=true;try{do{again=false;await fn()}while(again)}finally{busy=false}})},
draft:(text,{refs,to}={})=>post({type:"apple-pi:draft",text,refs,to}),propose:(operation,params,more={})=>ask({type:"apple-pi:propose",operation,params,...more}),
withdraw:(act)=>post({type:"apple-pi:withdraw",act}),open:(ref)=>post({type:"apple-pi:open",ref}),attach:(ref)=>post({type:"apple-pi:attach",ref}),render}})()`;

export function frameTheme() {
  const root = getComputedStyle(document.documentElement);
  const tokens = [...root]
    .filter((name) => name.startsWith("--"))
    .map((name) => `${name}:${root.getPropertyValue(name)}`);
  return {
    palette: document.documentElement.dataset.palette ?? "apple-pi",
    scheme: document.documentElement.dataset.theme ?? "light dark",
    css: `:where(:root){${tokens.join(";")}}`.replaceAll("\n", " "),
  };
}

export function watchFrameTheme(send: () => void) {
  const observer = new MutationObserver(send);
  observer.observe(document.documentElement, { attributeFilter: ["data-theme", "data-palette"] });
  return observer;
}

// The page's own identity, as applePi.view: its file, revision, owner, task and the directory its paths are relative to.
export type FrameIdentity = { path: string; revision: string; owner: string | null; task: number | null; dir: string };

export function frameHead(view?: FrameIdentity) {
  return isolatedHead(script(JSON.stringify(view ?? null).replaceAll("<", "\\u003c")));
}

export function isolatedHead(bridge: string) {
  const { scheme, css, palette } = frameTheme();
  // Keep the tokens in their own sheet, before any authored overrides. A resync after navigation
  // catches changes during the POST without firing onChange for an unchanged initial snapshot.
  const theme = `const meta=document.querySelector('meta[name="color-scheme"]'),tokens=document.querySelector("style");
    document.documentElement.dataset.palette=${JSON.stringify(palette).replaceAll("<", "\\u003c")};
    function applyTheme({scheme,css,palette}){
      if(meta.content===scheme&&tokens.textContent===css&&document.documentElement.dataset.palette===palette)return false;
      document.documentElement.dataset.palette=palette;meta.content=scheme;tokens.textContent=css;return true;
    }`;
  // One line, so line n of the agent's file is line n + 1 of the page and an error's place is the file's.
  const head = `<!doctype html><meta name="color-scheme" content="${scheme}"><style>${css}</style><style>${style}</style><script>(()=>{${theme}${bridge}})()</script>`;
  return `${head.replaceAll("\n", " ")}\n`;
}

// POST rather than srcdoc: /frame sets sandbox and resource restrictions before parsing.
export function postFrame(name: string, doc: string) {
  const post = Object.assign(document.createElement("form"), { method: "post", action: "/frame", target: name });
  post.append(Object.assign(document.createElement("input"), { type: "hidden", name: "doc", value: doc }));
  document.body.append(post);
  post.submit();
  post.remove();
}
