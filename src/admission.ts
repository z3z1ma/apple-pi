export interface AdmissionReading {
  reserved: number;
  total: number;
  queued: number;
}

// One host-wide reservation budget. Each reservation waits in arrival order until its load fits under the
// total, holds the load until released, and lowering the total only delays later admissions.
export function createAdmission(total: number, changed: (reading: AdmissionReading) => void) {
  const held = new Set<{ load: number }>();
  const queue: { load: number; admit: () => void }[] = [];

  const reading = (): AdmissionReading => ({ reserved: [...held].reduce((sum, h) => sum + h.load, 0), total, queued: queue.length });

  function admitWaiting() {
    while (queue.length && reading().reserved + queue[0].load <= total) queue.shift()!.admit();
    changed(reading());
  }

  // Resolves with the release function once admitted; rejects if the signal aborts while queued.
  function reserve(load: number, signal?: AbortSignal) {
    if (!(load >= 0 && load <= 10)) throw new Error(`A load estimate is a number from 0 to 10, not ${load}.`);
    return new Promise<() => void>((resolve, reject) => {
      if (signal?.aborted) return reject(new Error("aborted"));
      const reservation = { load };
      const release = () => held.delete(reservation) && admitWaiting();
      const waiter = {
        load,
        admit: () => {
          signal?.removeEventListener("abort", leave);
          held.add(reservation);
          resolve(release);
        },
      };
      const leave = () => {
        queue.splice(queue.indexOf(waiter), 1);
        admitWaiting();
        reject(new Error("aborted"));
      };
      signal?.addEventListener("abort", leave, { once: true });
      queue.push(waiter);
      admitWaiting();
    });
  }

  function setTotal(value: number) {
    if (!(value >= 0)) throw new Error(`The Bash budget is a number of at least 0, not ${value}.`);
    total = value;
    admitWaiting();
  }

  return { reserve, setTotal, reading };
}

export type Admission = ReturnType<typeof createAdmission>;
