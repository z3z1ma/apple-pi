import { frameFonts } from "./fonts.ts";
import { validateElicitationAnswer, type ElicitationAnswer, type ElicitationSpec } from "../core/elicitation.ts";
import { frameTheme, isolatedHead, postFrame, watchFrameTheme } from "./views/kit.ts";

// No app shim, workspace reads, operations, or host event stream. A private port also
// prevents a subsequent navigation in the same WindowProxy from receiving a shared draft.
// Snapshot synchronously but coalesce rapid slider/registration changes before they cross
// the port. Only the latest candidate can be compared, never a queue of stale proposals.
function bridge(nonce: string) {
  return `(()=>{
    const {port1,port2}=new MessageChannel(), listeners=new Set();
    parent.postMessage('${nonce}', '*', [port2]);
    port1.onmessage=({data})=>{
      if(data.fonts) installFonts(data.fonts);
      if(data.scheme) applyTheme(data);
      if(data.draft) for(const fn of [...listeners]) fn(data.draft);
    };
    const post=port1.postMessage.bind(port1), later=setTimeout.bind(window);
    let queued=false, proposal, listening=false;
    function flush(){
      queued=false;
      const active=listeners.size>0;
      if(active!==listening){listening=active;post(active)}
      if(proposal!==undefined){post(proposal);proposal=undefined}
    }
    function notify(){if(!queued){queued=true;later(flush,50)}}
    window.decision=Object.freeze({
      propose(answer){
        let text;
        try{text=JSON.stringify(answer)}catch{}
        proposal=typeof text==='string' && text.length<=128000 ? text : '';
        notify();
      },
      onDraft(fn){
        if(typeof fn!=='function') throw new TypeError('Expected a draft callback');
        listeners.add(fn);notify();return ()=>{listeners.delete(fn);notify()};
      }
    });
  })()`;
}

export function readProposal(spec: ElicitationSpec, data: unknown): ElicitationAnswer {
  if (typeof data !== "string" || !data || data.length > 128000) throw new Error("Invalid or oversized proposal.");
  const answer: unknown = JSON.parse(data);
  validateElicitationAnswer(spec, answer, true);
  if (!Object.keys(answer).length) throw new Error("No fields proposed.");
  return answer;
}

export function connectDecision(frame: HTMLIFrameElement, html: string, receive: (message: unknown) => void) {
  let port: MessagePort | undefined;
  const nonce = crypto.getRandomValues(new Uint32Array(4)).join("-");
  const sendFonts = frameFonts();
  const sendTheme = () => port?.postMessage(frameTheme());
  function accept(event: MessageEvent) {
    if (event.source !== frame.contentWindow || event.origin !== "null" || event.data !== nonce || !event.ports[0])
      return;
    removeEventListener("message", accept);
    port = event.ports[0];
    port.onmessage = ({ data }) => receive(data);
    sendFonts(port);
    sendTheme();
  }
  addEventListener("message", accept);
  const themed = watchFrameTheme(sendTheme);
  postFrame(
    frame.name,
    isolatedHead(bridge(nonce)) +
      `<style>:where(input,select,textarea,button,progress,meter){box-sizing:border-box;max-width:100%;min-width:0}:where(button){height:auto;min-height:28px}:where(input[type=range]){margin:0;padding:0;vertical-align:middle}</style>` +
      html,
  );
  return {
    send(draft: ElicitationAnswer) {
      port?.postMessage({ draft });
    },
    close() {
      removeEventListener("message", accept);
      themed.disconnect();
      port?.close();
    },
  };
}
