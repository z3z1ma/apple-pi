import { useEffect, useRef, useState } from "react";
import type { DeviceInvite, DeviceList } from "../core/devices.ts";
import { request } from "./api.ts";

type Pairing = DeviceInvite | NonNullable<DeviceList["pending"]> | { id: string; approved: true; expiresAt: number };
type Action = "invite" | "approve" | "cancel" | "revoke";

function change(action: Action | "access", body: object) {
  return request(`/api/devices/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
    keepalive: action === "cancel",
  });
}

export function useDevices() {
  const [list, setList] = useState<DeviceList>();
  const [pairing, setPairing] = useState<Pairing>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [revision, refresh] = useState(0);
  const read = useRef<AbortController | null>(null);
  const closed = useRef(false);
  const unapproved = useRef<string | undefined>(undefined);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (unapproved.current) change("cancel", { id: unapproved.current }).catch(() => {});
    };
  }, []);

  const id = pairing?.id;
  const expiry = pairing?.expiresAt;
  const checkingCode = Boolean(pairing && "match" in pairing);
  useEffect(() => {
    if (!expiry) return;
    const timeout = setTimeout(() => {
      unapproved.current = undefined;
      setPairing(undefined);
      setNotice("Pairing timed out. Check the device list before trying again.");
      refresh((n) => n + 1);
    }, expiry - Date.now());
    return () => clearTimeout(timeout);
  }, [expiry]);

  // Poll only during a pairing. A write invalidates the current snapshot, even
  // if the write failed locally: the host may have received it.
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    read.current = controller;
    const { signal } = controller;
    let timer: ReturnType<typeof setTimeout>;
    function update(next: DeviceList) {
      setList(next);
      setError("");
      const paired = next.devices.find((device) => device.id === id);
      if (paired) {
        setPairing(undefined);
        setNotice(`${paired.name} paired.`);
      } else if (next.pending && next.pending.expiresAt > Date.now()) {
        unapproved.current = next.pending.id;
        setPairing(next.pending);
      } else if (checkingCode || (id && !next.origin)) {
        unapproved.current = undefined;
        setPairing(undefined);
        setNotice("This request is no longer pending.");
      }
    }
    async function load() {
      try {
        const response = await request("/api/devices", {
          cache: "no-store",
          signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error();
        const next: DeviceList = await response.json();
        if (!signal.aborted) update(next);
      } catch {
        if (!signal.aborted) setError("Could not refresh devices.");
      }
      if (!signal.aborted) setSyncing(false);
      if (!signal.aborted && id) timer = setTimeout(load, 1500);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy, revision, id, checkingCode]);

  function begin() {
    read.current?.abort();
    setBusy(true);
    setError("");
    setNotice("");
  }
  function finish() {
    setBusy(false);
    setSyncing(true);
    refresh((n) => n + 1);
  }

  async function invite() {
    const response = await change("invite", {});
    if (!response.ok) throw new Error();
    const next: DeviceInvite = await response.json();
    if (closed.current) return void change("cancel", { id: next.id }).catch(() => {});
    unapproved.current = next.id;
    setPairing(next);
  }

  async function access(bind: string | null, pair = false) {
    begin();
    try {
      const response = await change("access", { bind });
      if (response.status === 409) {
        const { error } = await response.json();
        setNotice(error);
        return;
      }
      if (!response.ok) throw new Error();
      if (pair && !closed.current) {
        await invite().catch(() => setNotice("Private access is on. Choose Pair phone to try the QR code again."));
      }
    } catch {
      setNotice("Could not confirm the change. Check private access before trying again.");
    } finally {
      finish();
    }
  }

  async function run(action: Action, target?: string) {
    begin();
    try {
      if (action === "invite") return await invite();
      const response = await change(action, { id: target });
      if (!response.ok && response.status !== 404) throw new Error();
      if (!response.ok) {
        if (target === id) {
          unapproved.current = undefined;
          setPairing(undefined);
        }
        setNotice("This request is no longer available. Check the updated device list.");
      } else if (action === "revoke") {
        setList((prev) => prev && { ...prev, devices: prev.devices.filter((device) => device.id !== target) });
        setNotice("Access revoked.");
      } else {
        unapproved.current = undefined;
        setPairing(
          action === "approve" && pairing
            ? { approved: true, id: pairing.id, expiresAt: pairing.expiresAt }
            : undefined,
        );
      }
    } catch {
      setNotice("Could not confirm the change. Check the device list and try again.");
    } finally {
      finish();
    }
  }
  function reload() {
    setNotice("");
    refresh((n) => n + 1);
  }
  return { list, pairing, error, notice, busy: busy || syncing, run, access, reload };
}
