// Both the UI and the owner tunnel need complete records, not HTTP chunks.
// Keep the 8-byte header attached so forwarding never re-encodes JPEGs.
export function packedRecords() {
  const header = new Uint8Array(8);
  const fields = new DataView(header.buffer);
  let target = header;
  let used = 0;
  function* read(chunk: Uint8Array) {
    let start = 0;
    while (start < chunk.length) {
      const count = Math.min(target.length - used, chunk.length - start);
      target.set(chunk.subarray(start, start + count), used);
      start += count;
      used += count;
      if (used !== target.length) continue;
      if (target === header) {
        const length = fields.getUint32(0);
        if (!length || length > 32 * 1024 * 1024) throw new Error("Invalid browser record length.");
        target = new Uint8Array(8 + length);
        target.set(header);
        continue;
      }
      const width = fields.getUint16(4);
      yield { bytes: target, frame: width !== 0, width, height: fields.getUint16(6) };
      target = header;
      used = 0;
    }
  }
  function finish() {
    if (used) throw new Error("Incomplete browser event.");
  }
  return { read, finish };
}
