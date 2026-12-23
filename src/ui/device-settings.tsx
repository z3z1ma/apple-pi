import { QRCodeSVG } from "qrcode.react";
import { useLayoutEffect, useRef, useState } from "react";
import type { DeviceList } from "../core/devices.ts";
import { useDevices } from "./devices.ts";
import { useNow } from "./time.tsx";
import "./device-settings.css";

type Model = ReturnType<typeof useDevices>;

function Setup({ port }: { port: number }) {
  return (
    <details className="device-setup">
      <summary>Connect a phone over a private network</summary>
      <p>
        On Android, restart the host with its own private IP and port. Apple Pi sets up encryption automatically.
        Connect your phone to the same network or VPN, then pair here or run <code>apple-pi pair</code> in another
        terminal.
      </p>
      <code>apple-pi --bind 10.8.0.1:4740</code>
      <p>
        For iPhone or existing HTTPS setups, use a dedicated address with a certificate your phone trusts. Forward HTTPS
        to <code>http://127.0.0.1:{port}</code> with a reverse proxy that preserves the original Host header and streams
        responses. Restart Apple Pi with the exact external origin, for example:
      </p>
      <code>APPLE_PI_PUBLIC_ORIGIN=https://work.example:8443</code>
      <p>
        Or use direct HTTPS with APPLE_PI_TLS_BIND, APPLE_PI_TLS_CERT and APPLE_PI_TLS_KEY. Desktop ports may change on
        restart.
      </p>
      <p>
        Using Tailscale? Check <strong>tailscale serve status</strong> first. If the address is unused, run this command
        here, wait five seconds and choose Refresh. Never use Funnel. Stop Serve with Ctrl-C before stopping the host.
      </p>
      <code>tailscale serve http://127.0.0.1:{port}</code>
    </details>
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
    if (scanning) panel.current?.scrollIntoView({ block: "nearest" });
  }, [scanning]);
  if (!pairing) return null;
  return (
    <div className="device-pair" ref={panel}>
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
      {list.origin ? <p className="device-origin">{list.origin}</p> : <Setup port={list.port} />}
      {model.pairing ? (
        <Pairing key={model.pairing.id} {...model} />
      ) : (
        list.origin && (
          <button
            type="button"
            className="btn"
            disabled={model.busy || !!model.error}
            onClick={() => model.run("invite")}
          >
            Pair phone
          </button>
        )
      )}
      {list.devices.length ? (
        <ul aria-label="Devices with access">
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
      {model.notice && <p role="status">{model.notice}</p>}
      {model.list ? (
        <DeviceControls model={model} list={model.list} />
      ) : (
        !model.error && <p role="status">Loading devices…</p>
      )}
    </section>
  );
}
