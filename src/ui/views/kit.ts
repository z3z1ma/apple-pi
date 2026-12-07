// What every agent-made HTML page gets in its head: the interface tokens as CSS variables, quiet styles for plain
// elements that any style of the page overrides, and `applePi` over the page's one message channel to the host,
// which also carries the page's uncaught errors out with their line and column in the agent's file.

const style = `
:where(:root){background:var(--bg);color:var(--fg);font:400 var(--sans)/1.5 var(--f-sans);-webkit-font-smoothing:antialiased}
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
:where(button,input,select,textarea){font:400 var(--sans)/1.3 var(--f-sans);color:var(--fg);border-radius:0}
:where(button){height:28px;padding:0 10px;border:1px solid var(--line-2);background:var(--bg);font-weight:500}
:where(button:hover){background:var(--bg-3)}:where(button:active){background:var(--line)}
:where(input:not([type=checkbox],[type=radio]),select,textarea){padding:var(--s1) var(--s2);border:1px solid var(--line-2);background:var(--bg)}
:where(input,select){height:28px}
:where(input:hover,select:hover,textarea:hover){border-color:var(--fg-3)}
:where(:focus-visible){outline:2px solid var(--ink);outline-offset:1px}
:where(:disabled){opacity:.4}
::selection{background:color-mix(in srgb,var(--ink) 18%,transparent)}`;

const script = `window.applePi=(()=>{let n=0;const asked=new Map(),changed=[];
const failed=(message)=>parent.postMessage({type:"apple-pi:error",message:String(message)},"*");
addEventListener("error",(e)=>failed(e.lineno?e.message+" (line "+(e.lineno-1)+", column "+e.colno+")":e.message));
addEventListener("unhandledrejection",(e)=>failed("unhandled rejection: "+(e.reason instanceof Error?e.reason.message:String(e.reason))));
addEventListener("message",({source,data})=>{if(source!==parent||!data)return;
if(data.type==="apple-pi:scheme")document.querySelector('meta[name="color-scheme"]').content=data.scheme;
if(data.type==="apple-pi:changed")changed.forEach((fn)=>fn());
if(data.type==="apple-pi:rows"&&asked.has(data.id)){const[ok,no]=asked.get(data.id);asked.delete(data.id);
data.error?no(new Error(data.error)):ok(data.rows.map((row)=>Object.fromEntries(data.columns.map((c,i)=>[c,row[i]]))))}
if(data.type==="apple-pi:value"&&asked.has(data.id)){const[ok,no]=asked.get(data.id);asked.delete(data.id);"error"in data?no(new Error(data.error)):ok(data.value)}});
const read=(source)=>new Promise((ok,no)=>{const id="applePi:"+n++;asked.set(id,[ok,no]);parent.postMessage({type:"apple-pi:read",id,source},"*")});
return{file:(path,as)=>read({file:path,as}),files:(glob,as)=>read({files:glob,as}),run:(command,args=[])=>read({run:command,args}),sql:(sql,params=[])=>new Promise((ok,no)=>{const id="applePi:"+n++;asked.set(id,[ok,no]);parent.postMessage({type:"apple-pi:sql",id,sql,params},"*")}),
onChange:(fn)=>{let busy,again;changed.push(async()=>{if(busy)return void(again=true);busy=true;try{do{again=false;await fn()}while(again)}finally{busy=false}})},draft:(text,{refs,to}={})=>parent.postMessage({type:"apple-pi:draft",text,refs,to},"*"),propose:(operation,params)=>parent.postMessage({type:"apple-pi:propose",operation,params},"*")}})()`;

const framePolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; form-action 'none'";

export const scheme = () => document.documentElement.dataset.theme ?? "light dark";

export function frameHead() {
  const root = getComputedStyle(document.documentElement);
  const tokens = [...root].filter((name) => name.startsWith("--")).map((name) => `${name}:${root.getPropertyValue(name)}`);
  // One line, so line n of the agent's file is line n + 1 of the page and an error's place is the file's.
  const head = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${framePolicy}"><meta name="color-scheme" content="${scheme()}"><style>:root{${tokens.join(";")}}${style}</style><script>${script}</script>`;
  return `${head.replaceAll("\n", " ")}\n`;
}
