// One task can move again before its views arrive. Keep the newest revision per
// task, limit simultaneous filesystem reads and commit at most once per frame.
export function taskViewQueue<T>(
  read: (id: number, signal: AbortSignal) => Promise<T>,
  publish: (updates: Map<number, T>) => void,
) {
  const controller = new AbortController();
  const versions = new Map<number, string>();
  const waiting = new Set<number>();
  let updates = new Map<number, T>();
  let active = 0;
  let frame: number | undefined;
  function flush() {
    frame = undefined;
    if (updates.size) publish(updates);
    updates = new Map();
  }
  async function load(id: number) {
    active++;
    const version = versions.get(id);
    try {
      const result = await read(id, controller.signal);
      if (controller.signal.aborted || version !== versions.get(id)) return;
      updates.set(id, result);
      frame ??= requestAnimationFrame(flush);
    } catch {
      // An unavailable instrument directory does not block the rest of the register.
    } finally {
      active--;
      pump();
    }
  }
  function pump() {
    while (active < 4 && waiting.size) {
      const id = waiting.values().next().value!;
      waiting.delete(id);
      void load(id);
    }
  }
  return {
    request(id: number, version: string) {
      if (versions.get(id) === version) return;
      versions.set(id, version);
      updates.delete(id);
      waiting.add(id);
      pump();
    },
    close() {
      waiting.clear();
      controller.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
