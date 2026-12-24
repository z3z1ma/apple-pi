import { QRCodeSVG } from "qrcode.react";
import { useLayoutEffect, useRef, useState } from "react";
import type { DeviceList, MobileAccess } from "../core/devices.ts";
import { useDevices } from "./devices.ts";
import { useNow } from "./time.tsx";
import "./device-settings.css";

type Model = ReturnType<typeof useDevices>;

function Setup({ model, mobile }: { model: Model; mobile: MobileAccess }) {
  const [choice, choose] = useState<string>();
  const [first] = mobile.addresses;
  if (!first)
    return mobile.error ? null : <p role="status">Connect to a private network or VPN, then choose Refresh.</p>;
  const host = choice ?? first.host;
  const selected = mobile.addresses.some((address) => address.host === host);
  return (
    <form
      className="device-setup"
      onSubmit={(event) => {
        event.preventDefault();
        if (!selected || model.busy || model.error) return;
        const port = Number(new FormData(event.currentTarget).get("port"));
        void model.access(`${host.includes(":") ? `[${host}]` : host}:${port}`, true);
      }}
    >
      <strong>Pair an Android phone</strong>
      <fieldset className="device-network" disabled={model.busy}>
        <label>
          Network
          <select required value={selected ? host : ""} onChange={(event) => choose(event.target.value)}>
            {!selected && <option value="">Choose a network</option>}
            {mobile.addresses.map(({ host, label }) => (
              <option key={host} value={host}>
                {host} · {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Port
          <input name="port" type="number" inputMode="numeric" min={1024} max={65535} required defaultValue={4740} />
        </label>
      </fieldset>
      {selected && host.includes(":") && <span className="device-origin">{host}</span>}
      <p id="device-consent">Allow paired phones on this network to connect. Private access stays on after restart.</p>
      <button
        type="submit"
        className="btn primary"
        aria-describedby="device-consent"
        disabled={model.busy || !!model.error || !selected}
      >
        Enable &amp; pair
      </button>
    </form>
  );
}

function AccessStatus({ model, mobile }: { model: Model; mobile: MobileAccess }) {
  return (
    <div className="device-head">
      <div>
        <strong className={mobile.active ? "device-online" : undefined}>
          Private access {mobile.active ? "on" : "unavailable"}
        </strong>
        <span className="device-origin">{mobile.bind}</span>
      </div>
      <button type="button" className="btn small" disabled={model.busy} onClick={() => model.access(null)}>
        Turn off
      </button>
    </div>
  );
}

function Connection({ model, list }: { model: Model; list: DeviceList }) {
  const { mobile, origin } = list;
  const disabled = model.busy || !!model.error;
  if (origin)
    return (
      <>
        {mobile?.active ? <AccessStatus model={model} mobile={mobile} /> : <p className="device-origin">{origin}</p>}
        <button type="button" className="btn primary" disabled={disabled} onClick={() => model.run("invite")}>
          Pair phone
        </button>
      </>
    );
  if (!mobile) return <p role="status">Phone pairing is unavailable.</p>;
  if (!mobile.bind) return <Setup model={model} mobile={mobile} />;
  return (
    <>
      <AccessStatus model={model} mobile={mobile} />
      <button type="button" className="btn" disabled={disabled} onClick={() => model.access(mobile.bind)}>
        Retry
      </button>
    </>
  );
}

function Expiration({ at }: { at: number }) {
  const remaining = Math.max(0, Math.ceil((at - useNow()) / 1000));
  return (
    <span className="device-time">
      Expires in {Math.floor(remaining / 60)}:{String(remaining % 60).padStart(2, "0")}
    </span>
  );
}

function CopyPairingLink({ uri }: { uri: string }) {
  const [status, setStatus] = useState<"copying" | "copied" | "failed">();
  async function copy() {
    setStatus("copying");
    try {
      await navigator.clipboard.writeText(uri);
      setStatus("copied");
    } catch {
      setStatus("failed");
    }
  }
  return (
    <details className="device-copy">
      <summary>Can’t scan?</summary>
      <p id="pairing-link-warning">
        This link is secret. Clipboard history may sync it to other devices. Paste only into Apple Pi on your own phone.
      </p>
      <button
        type="button"
        className="btn"
        aria-describedby="pairing-link-warning"
        disabled={status === "copying"}
        onClick={copy}
      >
        Copy pairing link
      </button>
      {status === "copied" && <p role="status">Pairing link copied. Clear your clipboard after use.</p>}
      {status === "failed" && <p role="alert">Could not copy. Allow clipboard access or scan the QR code.</p>}
    </details>
  );
}

function Pairing({ pairing, busy, run, error }: Model) {
  const panel = useRef<HTMLDivElement>(null);
  const scanning = pairing && "uri" in pairing;
  useLayoutEffect(() => {
    if (scanning) {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "nearest" });
    }
  }, [scanning]);
  if (!pairing) return null;
  return (
    <div className="device-pair" ref={panel} tabIndex={-1} role="group" aria-label="Phone pairing">
      {"uri" in pairing ? (
        <>
          <p>Scan with Apple Pi on your phone. Keep this code private and Settings open.</p>
          <QRCodeSVG value={pairing.uri} level="M" size={240} marginSize={4} title="One-time pairing code" />
          <CopyPairingLink uri={pairing.uri} />
        </>
      ) : "match" in pairing ? (
        <>
          <p role="status">
            Check the code on{" "}
            <strong>
              <bdi>{pairing.name}</bdi>
            </strong>
            . Approve only if it matches. This grants access as you.
          </p>
          <strong className="device-match" dir="ltr">
            {pairing.match}
          </strong>
        </>
      ) : (
        <p role="status">Approved. Keep Apple Pi open on your phone to finish pairing.</p>
      )}
      <Expiration at={pairing.expiresAt} />
      <div className="device-actions">
        <button type="button" className="btn" disabled={busy} onClick={() => run("cancel", pairing.id)}>
          Cancel pairing
        </button>
        {"match" in pairing && (
          <button
            type="button"
            className="btn primary"
            disabled={busy || !!error}
            onClick={() => run("approve", pairing.id)}
          >
            Codes match · Approve
          </button>
        )}
      </div>
    </div>
  );
}

const date = new Intl.DateTimeFormat([], { dateStyle: "medium", timeStyle: "short" });
function PairedDevice({ device, busy, run }: Pick<Model, "busy" | "run"> & { device: DeviceList["devices"][number] }) {
  const [confirm, setConfirm] = useState(false);
  return (
    <li>
      <div className="device-head">
        <strong>
          <bdi>{device.name}</bdi>
        </strong>
        {!confirm && (
          <button type="button" className="btn small" disabled={busy} onClick={() => setConfirm(true)}>
            Revoke…
          </button>
        )}
      </div>
      <p>
        Paired {date.format(device.createdAt)}
        <br />
        Last used {date.format(device.lastUsedAt)}
      </p>
      {confirm && (
        <>
          <p>Sign out this device and require pairing again?</p>
          <div className="device-actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setConfirm(false)}>
              Keep access
            </button>
            <button type="button" className="btn stop" disabled={busy} onClick={() => run("revoke", device.id)}>
              Revoke access
            </button>
          </div>
        </>
      )}
    </li>
  );
}

function DeviceControls({ model, list }: { model: Model; list: DeviceList }) {
  return (
    <>
      {model.pairing ? <Pairing key={model.pairing.id} {...model} /> : <Connection model={model} list={list} />}
      {list.devices.length ? (
        <ul aria-label="Paired devices">
          {list.devices.map((device) => (
            <PairedDevice key={device.id} device={device} busy={model.busy} run={model.run} />
          ))}
        </ul>
      ) : (
        <p className="device-empty">No devices paired.</p>
      )}
    </>
  );
}

export function DeviceSettings() {
  const model = useDevices();
  return (
    <section id="device-settings" aria-labelledby="device-heading">
      <div className="device-head">
        <h3 id="device-heading">Paired devices</h3>
        <button type="button" className="btn small" disabled={model.busy} onClick={model.reload}>
          Refresh
        </button>
      </div>
      {model.error && <p role="alert">{model.error} Choose Refresh to try again.</p>}
      {model.notice ? (
        <p role="status">{model.notice}</p>
      ) : (
        model.list?.mobile?.error && <p role="alert">{model.list.mobile.error}</p>
      )}
      {model.list ? (
        <DeviceControls model={model} list={model.list} />
      ) : (
        !model.error && <p role="status">Loading devices…</p>
      )}
    </section>
  );
}
