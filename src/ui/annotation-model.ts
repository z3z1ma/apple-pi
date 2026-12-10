// The annotation is ordinary editable draft text, with its exact reference alongside it.
export type Annotation = { reference: string; label: string; quote?: string };
export function annotationText(target: Annotation, text: string) {
  return [
    `Comment on ${target.label} (${target.reference})`,
    ...(target.quote?.trim()
      ? target.quote
          .trim()
          .split("\n")
          .map((line) => `> ${line}`)
      : []),
    text.trim(),
  ].join("\n");
}

export type Point = [number, number];
export type Region = [number, number, number, number];
export function imagePoint(
  x: number,
  y: number,
  width: number,
  height: number,
  naturalWidth: number,
  naturalHeight: number,
): Point {
  const clamp = (n: number, max: number) => Math.round(Math.max(0, Math.min(max, n)));
  return [clamp((x / width) * naturalWidth, naturalWidth), clamp((y / height) * naturalHeight, naturalHeight)];
}
export function regionBetween(a: Point, b: Point): Region {
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
}
export function regionReference(reference: string, region: Region | null) {
  return region && region[2] && region[3]
    ? `${reference}${reference.includes("#") ? "&" : "#"}rect=${region.join(",")}`
    : reference;
}

export function imageFragment(reference: string) {
  const fragment = reference.split("#")[1] ?? "";
  const params = new URLSearchParams(fragment);
  const rect = /^(\d+),(\d+),(\d+),(\d+)$/.exec(params.get("rect") ?? "");
  return {
    image: params.get("image"),
    attachment: params.get("attachment"),
    region: rect ? (rect.slice(1).map(Number) as Region) : undefined,
  };
}
