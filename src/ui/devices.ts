import { useEffect, useRef, useState } from "react";
import type { DeviceInvite, DeviceList } from "../core/devices.ts";
import { request } from "./api.ts";

type Pairing = DeviceInvite | NonNullable<DeviceList["pending"]> | { id: string; approved: true; expiresAt: number };
type Action = "invite" | "approve" | "cancel" | "revoke";

async function change(action: Action, id?: string) {
  const response = await request(`/api/devices/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id }),
    signal: AbortSignal.timeout(10000),
    keepalive: action === "cancel",
  });
  if (!response.ok && response.status !== 404) throw new Error(`Device request failed (${response.status}).`);
  return response;
}

export function useDevices() {
  const [list, setList] = useState<DeviceList>();
  const [pairing, setPairing] = useState<Pairing>();
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, refresh] = useState(0);
  const read = useRef<AbortController | null>(null);
  const closed = useRef(false);
  const unapproved = useRef<string | undefined>(undefined);

  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
      if (unapproved.current) change("cancel", unapproved.current).catch(() => {});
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
      } else if (checkingCode) {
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
      if (!signal.aborted && id) timer = setTimeout(load, 1500);
    }
    load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [busy, revision, id, checkingCode]);

  async function run(action: Action, target?: string) {
    read.current?.abort();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await change(action, target);
      if (!response.ok) {
        if (target === id) {
          unapproved.current = undefined;
          setPairing(undefined);
        }
        setNotice("This request is no longer available. Check the updated device list.");
      } else if (action === "invite") {
        const invite: DeviceInvite = await response.json();
        if (closed.current) return void change("cancel", invite.id).catch(() => {});
        unapproved.current = invite.id;
        setPairing(invite);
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
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return { list, pairing, error, notice, busy, run, reload: () => refresh((n) => n + 1) };
}
