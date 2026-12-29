export const previewTtlMs = 7 * 24 * 60 * 60 * 1000;

export const previewMaxWidth = 640;
export const previewMaxHeight = 380;
export const previewByteLimit = 160 * 1024;
export const previewPrefix = "data:image/webp;base64,";
export const previewDataLimit = previewPrefix.length + Math.ceil(previewByteLimit / 3) * 4;

export interface AppPreview {
  path: string;
  trajectory: string;
  revision: string;
  image: string;
  at: number;
}
