import { ProviderSettings } from "./provider-settings.tsx";
import { personalKey } from "./identity.ts";
import { spellbook, type SpellLanguage } from "../core/spellbook.ts";
import { paletteId, spellLanguageId } from "../core/desktop-preferences.ts";
import { palettes, type PaletteId } from "./palettes.ts";
import { decodePreference, savePreference, setSpellLanguage, useSpellLanguage } from "./preferences.ts";
import { Kbd, quickBinding } from "./keys.tsx";
import { panelCommand, quickKey } from "./quick-key.ts";
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { useNotifyPermission } from "./attention.ts";
import {
  SOUND_OPTIONS,
  previewNotificationSound,
  setSoundPreferences,
  useSoundPreferences,
  type SoundId,
} from "./notification-sounds.ts";
import "./settings.css";

const PALETTE = "apple-pi-palette";
const palette = (): PaletteId => decodePreference(localStorage.getItem(personalKey(PALETTE)), paletteId, "apple-pi");
const THEME = "apple-pi-theme";
type Theme = "system" | "light" | "dark";
const theme = (): Theme => {
  const chosen = localStorage.getItem(personalKey(THEME));
  return chosen === "light" || chosen === "dark" ? chosen : "system";
};
export const applyTheme = () => {
  const root = document.documentElement;
  const id = palette();
  if (root.dataset.palette !== id) {
    const previous = paletteId.safeParse(root.dataset.palette);
    if (previous.success)
      for (const role of Object.keys(palettes[previous.data].tokens)) root.style.removeProperty(role);
    for (const [role, value] of Object.entries(palettes[id].tokens)) root.style.setProperty(role, value);
    root.dataset.palette = id;
  }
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
export function setPalette(id: PaletteId) {
  savePreference(PALETTE, id);
  applyTheme();
}
export const toggleTheme = () => setTheme(isDark() ? "light" : "dark");

export const openSettings = () => {
  const dialog = document.querySelector<HTMLDialogElement>("#settings");
  dialog?.showModal();
  dialog?.querySelector(".settings-body")?.scrollTo(0, 0);
};

function PalettePicker({ selected, choose }: { selected: PaletteId; choose: (id: PaletteId) => void }) {
  return (
    <div className="theme-gallery" role="radiogroup" aria-label="Color palette">
      {paletteId.options.map((id) => {
        const { name, tokens } = palettes[id];
        return (
          <label key={id} className="theme-choice">
            <input type="radio" name="palette" value={id} checked={selected === id} onChange={() => choose(id)} />
            <svg
              className="theme-sample"
              aria-hidden="true"
              style={tokens as CSSProperties}
              viewBox="0 0 128 46"
              preserveAspectRatio="none"
            >
              <rect width="128" height="46" fill="var(--bg)" />
              <rect width="36" height="46" fill="var(--bg-2)" />
              <path d="M36 0v46" stroke="var(--line)" />
              <path d="M6 10h19M6 35h14" stroke="var(--fg-3)" strokeWidth="2" />
              <rect y="17" width="36" height="11" fill="var(--select)" />
              <path d="M1 17v11M6 22h23" stroke="var(--ink)" strokeWidth="2" />
              <path d="M46 10h35" stroke="var(--fg)" strokeWidth="4" />
              <path d="M46 19h67M46 24h49" stroke="var(--fg-3)" strokeWidth="2" />
              <path d="M46 35h7" stroke="var(--ok)" strokeWidth="5" />
              <path d="M56 35h7" stroke="var(--attn-mark)" strokeWidth="5" />
              <path d="M66 35h7" stroke="var(--fail)" strokeWidth="5" />
              <rect x="94" y="31" width="24" height="9" fill="var(--ink)" />
            </svg>
            <span>{name}</span>
          </label>
        );
      })}
    </div>
  );
}

const languageLabels: Record<SpellLanguage, string> = {
  verbs: "Verbs",
  conversation: "Conversation",
  concepts: "Concepts",
  magic: "Magic",
};

function SpellLanguagePicker() {
  const selected = useSpellLanguage();
  const example = spellbook["second-opinion"]!;
  return (
    <section className="spell-language">
      <h3 className="label" id="spell-language-label">
        Spellbook language
      </h3>
      <p id="spell-language-hint">Same spells, different names. For a second opinion:</p>
      <div role="radiogroup" aria-labelledby="spell-language-label" aria-describedby="spell-language-hint">
        {spellLanguageId.options.map((id) => (
          <label key={id}>
            <input
              type="radio"
              name="spell-language"
              value={id}
              checked={selected === id}
              onChange={() => setSpellLanguage(id)}
              aria-label={languageLabels[id]}
              aria-describedby={`spell-example-${id}`}
            />
            {languageLabels[id]}
            <code id={`spell-example-${id}`}>/{example.names[id]}</code>
          </label>
        ))}
      </div>
    </section>
  );
}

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
  const [open, setOpen] = useState(false);
  const [appearance, setAppearance] = useState(theme);
  const [selected, setSelected] = useState(palette);
  useEffect(() => {
    const update = () => {
      setAppearance(theme());
      setSelected(palette());
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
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
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open) {
          setAppearance(theme());
          setSelected(palette());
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
          <label className="theme-mode">
            <span className="label" id="settings-theme-label">
              Theme
            </span>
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
          <PalettePicker
            selected={selected}
            choose={(id) => {
              setPalette(id);
              setSelected(id);
            }}
          />
        </section>
        <SpellLanguagePicker />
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
        {open && <ProviderSettings />}
      </div>
      <footer className="settings-foot">
        <button type="button" className="btn primary" onClick={() => dialog.current?.close()}>
          Done
        </button>
      </footer>
    </dialog>
  );
}
