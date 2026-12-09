// Runs first in the host's components inside an agent's HTML page, before anything reads storage or the network. The
// frame has neither: its storage is memory, and fetch asks the host page, which answers only the reads its
// components make (see HtmlFrame). The token the components' requests carry is a placeholder; the host page signs them.
const memory = new Map<string, string>([["apple-pi-token", "frame"]]);
const storage = {
  getItem: (key: string) => memory.get(key) ?? null,
  setItem: (key: string, value: string) => void memory.set(key, String(value)),
  removeItem: (key: string) => void memory.delete(key),
  clear: () => memory.clear(),
  key: (at: number) => [...memory.keys()][at] ?? null,
  get length() {
    return memory.size;
  },
};
Object.defineProperty(window, "sessionStorage", { value: storage });
Object.defineProperty(window, "localStorage", { value: storage });

type Waiting = {
  resolve: (response: Response) => void;
  reject: (error: unknown) => void;
  body?: ReadableStreamDefaultController<Uint8Array>;
};
const waiting = new Map<string, Waiting>();
let next = 0;

window.fetch = (input: RequestInfo | URL, init: RequestInit = {}) =>
  new Promise<Response>((resolve, reject) => {
    const id = `fetch:${next++}`;
    const aborted = () => {
      parent.postMessage({ type: "apple-pi:abort", id }, "*");
      const w = waiting.get(id);
      waiting.delete(id);
      w?.body?.error(new DOMException("aborted", "AbortError"));
      reject(new DOMException("aborted", "AbortError"));
    };
    if (init.signal?.aborted) return aborted();
    init.signal?.addEventListener("abort", aborted);
    waiting.set(id, { resolve, reject });
    const path = input instanceof Request ? input.url : String(input);
    parent.postMessage(
      {
        type: "apple-pi:fetch",
        id,
        path,
        method: init.method ?? "GET",
        body: typeof init.body === "string" ? init.body : null,
      },
      "*",
    );
  });

function response(
  w: Waiting,
  data: { id: string; error?: string; stream?: boolean; status: number; headers: HeadersInit; body: BodyInit },
) {
  if (data.error !== undefined) return (waiting.delete(data.id), w.reject(new TypeError(data.error)));
  if (data.stream)
    return w.resolve(
      new Response(new ReadableStream<Uint8Array>({ start: (body) => void (w.body = body) }), {
        status: data.status,
        headers: data.headers,
      }),
    );
  return (waiting.delete(data.id), w.resolve(new Response(data.body, { status: data.status, headers: data.headers })));
}

addEventListener("message", ({ source, data }) => {
  const w = source === parent && data ? waiting.get(data.id) : undefined;
  if (!w) return;
  if (data.type === "apple-pi:response") return response(w, data);
  if (data.type === "apple-pi:chunk") w.body?.enqueue(new Uint8Array(data.bytes));
  if (data.type === "apple-pi:end") {
    waiting.delete(data.id);
    w.body?.close();
  }
});
