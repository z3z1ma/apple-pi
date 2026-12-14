import { personalKey } from "./identity.ts";
import { savePreference } from "./preferences.ts";
import { Kbd, quickBinding } from "./keys.tsx";
import { panelCommand, quickKey } from "./quick-key.ts";
import { useEffect, useRef, useState } from "react";
import { useNotifyPermission } from "./attention.ts";
import {
  SOUND_OPTIONS,
  previewNotificationSound,
  setSoundPreferences,
  useSoundPreferences,
  type SoundId,
} from "./notification-sounds.ts";
import "./settings.css";

const THEME = "apple-pi-theme";
type Theme = "system" | "light" | "dark";
const theme = (): Theme => {
  const chosen = localStorage.getItem(personalKey(THEME));
  return chosen === "light" || chosen === "dark" ? chosen : "system";
};
export const applyTheme = () => {
  const chosen = theme();
  if (chosen === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = chosen;
};
export const isDark = () =>
  document.documentElement.dataset.theme
    ? document.documentElement.dataset.theme === "dark"
    : matchMedia("(prefers-color-scheme: dark)").matches;
function setTheme(chosen: Theme) {
  savePreference(THEME, chosen);
  applyTheme();
}
export const toggleTheme = () => setTheme(isDark() ? "light" : "dark");

export const openSettings = () => document.querySelector<HTMLDialogElement>("#settings")?.showModal();

function QuickPanelSettings() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof panelCommand>>>();
  async function change(command: "status" | "enable" | "disable") {
    setStatus(undefined);
    setStatus(await panelCommand(command));
  }
  useEffect(() => {
    change("status");
  }, []);
  const enabled = status === "enabled";
  return (
    <section>
      <h3 className="label">Global shortcut</h3>
      <label className="sound-toggle">
        <input
          type="checkbox"
          checked={enabled}
          disabled={!status || status === "unavailable"}
          onChange={(event) => change(event.target.checked ? "enable" : "disable")}
        />
        <span>
          Open Needs you from any app <Kbd of={quickBinding} />
        </span>
      </label>
      {status === "conflict" && <p role="status">Shortcut unavailable or already in use.</p>}
      {status === "blocked" && (
        <div className="settings-notifications">
          <p role="status">Saved shortcut unavailable. Check the box to retry or turn it off.</p>
          <button type="button" className="btn" onClick={() => change("disable")}>
            Turn off
          </button>
        </div>
      )}
      {status === "unavailable" && <p role="status">Shortcut settings unavailable.</p>}
    </section>
  );
}

export function Settings() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [appearance, setAppearance] = useState(theme);
  const sounds = useSoundPreferences();
  const { native, permission, ask } = useNotifyPermission();
  const [previewFailed, setPreviewFailed] = useState(false);
  async function preview() {
    setPreviewFailed(!(await previewNotificationSound(sounds.sound)));
  }
  return (
    <dialog
      ref={dialog}
      id="settings"
      aria-labelledby="settings-title"
      onToggle={(event) => {
        if (event.currentTarget.open) {
          setAppearance(theme());
          setPreviewFailed(false);
        }
      }}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}
    >
      <header className="settings-head">
        <h2 id="settings-title">Settings</h2>
      </header>
      <div className="form settings-body">
        <section>
          <h3 className="label">Appearance</h3>
          <label>
            <span id="settings-theme-label">Theme</span>
            <select
              aria-labelledby="settings-theme-label"
              value={appearance}
              onChange={(event) => {
                const chosen = event.target.value as Theme;
                setAppearance(chosen);
                setTheme(chosen);
              }}
            >
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
        </section>
        <section>
          <h3 className="label">Notification sounds</h3>
          <label className="sound-toggle">
            <input
              type="checkbox"
              checked={!sounds.muted}
              onChange={(event) => setSoundPreferences({ muted: !event.target.checked })}
            />
            Play sounds for agent replies and messages to you
          </label>
          <div className="settings-sound-controls">
            <label>
              <span id="settings-sound-label">Sound</span>
              <select
                aria-labelledby="settings-sound-label"
                value={sounds.sound}
                onChange={(event) => {
                  setSoundPreferences({ sound: event.target.value as SoundId });
                  setPreviewFailed(false);
                }}
              >
                {SOUND_OPTIONS.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn" type="button" onClick={preview}>
              Preview sound
            </button>
          </div>
          {previewFailed && <p role="status">Sound playback is unavailable in this browser.</p>}
        </section>
        <section>
          <h3 className="label">Desktop notifications</h3>
          <div className="settings-notifications">
            <p>
              {!permission
                ? "Unavailable"
                : permission === "granted"
                  ? "Allowed"
                  : permission === "denied"
                    ? native
                      ? "Blocked in System Settings → Notifications → Apple Pi"
                      : "Blocked in browser settings"
                    : "Not enabled"}
            </p>
            {permission === "default" && (
              <button className="btn" type="button" onClick={ask}>
                Enable notifications
              </button>
            )}
          </div>
        </section>
        {quickKey && <QuickPanelSettings />}
      </div>
      <footer className="settings-foot">
        <button type="button" className="btn primary" onClick={() => dialog.current?.close()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}
