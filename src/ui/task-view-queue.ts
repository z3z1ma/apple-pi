// Keep one batch in flight. A directory can change again before its listing
// arrives: never publish an obsolete response, even while awaiting a frame.
export function taskViewQueue<T>(
  size: number,
  read: (ids: number[], signal: AbortSignal) => Promise<Record<number, T>>,
  publish: (updates: Map<number, T>) => void,
) {
  const controller = new AbortController();
  const versions = new Map<number, string>();
  const waiting = new Set<number>();
  let updates = new Map<number, T>();
  let active = false;
  let frame: number | undefined;
  function flush() {
    frame = undefined;
    if (updates.size) publish(updates);
    updates = new Map();
  }
  function takeBatch() {
    const batch = new Map<number, string>();
    for (const id of waiting) {
      waiting.delete(id);
      batch.set(id, versions.get(id)!);
      if (batch.size === size) break;
    }
    return batch;
  }
  async function pump() {
    if (active || !waiting.size) return;
    active = true;
    const batch = takeBatch();
    try {
      const lists = await read([...batch.keys()], controller.signal);
      if (controller.signal.aborted) return;
      for (const [id, version] of batch) {
        if (version === versions.get(id)) updates.set(id, lists[id]!);
      }
      frame ??= requestAnimationFrame(flush);
    } catch {
      // Retry on the next refresh, not in a tight loop while offline.
      for (const [id, version] of batch) if (version === versions.get(id)) versions.delete(id);
    } finally {
      active = false;
      void pump();
    }
  }
  return {
    request(wanted: Map<number, string>) {
      for (const id of versions.keys()) {
        if (wanted.has(id)) continue;
        versions.delete(id);
        waiting.delete(id);
        updates.delete(id);
      }
      for (const [id, version] of wanted) {
        if (versions.get(id) === version) continue;
        versions.set(id, version);
        updates.delete(id);
        waiting.add(id);
      }
      void pump();
    },
    close() {
      waiting.clear();
      controller.abort();
      if (frame !== undefined) cancelAnimationFrame(frame);
    },
  };
}
