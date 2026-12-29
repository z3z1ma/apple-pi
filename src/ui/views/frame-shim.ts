// Runs before native components read storage or issue requests. Their storage is memory
// and their placeholder bearer token never crosses the app's fetch bridge.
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
// An opaque frame has no accessible embedding element. WebKit can throw instead of returning null.
Object.defineProperty(window, "frameElement", { value: null });
Object.defineProperty(window, "sessionStorage", { value: storage });
Object.defineProperty(window, "localStorage", { value: storage });

window.fetch = (window as unknown as { applePi: { fetch: typeof fetch } }).applePi.fetch;
