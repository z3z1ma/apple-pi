export const defaultWorkerTimeout = 10 * 60_000;
export const maxWorkerTimeout = 60 * 60_000;

export function workerTimeoutLabel(ms: number) {
  if (ms === 3_600_000) return "1 hour";
  if (ms === 60_000) return "1 minute";
  return ms % 60_000 === 0 ? `${ms / 60_000} minutes` : `${ms / 1000} seconds`;
}
