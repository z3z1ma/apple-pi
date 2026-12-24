import { RefFace } from "./ref-face.tsx";

// Remote evidence isn't a local path or entry. Keep the exact citation selectable
// without offering a preview or implying that this workspace verified the bytes.
export function Citation({ value }: { value: string }) {
  return (
    <span className="ref ref-chip" title="Remote reference · Preview unavailable">
      <RefFace value={value}>{value}</RefFace>
    </span>
  );
}
