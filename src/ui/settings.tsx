import { shareOrigin } from "./route.ts";
import { showBackgroundAlerts, showSavedHosts } from "./mobile-shell.ts";
import { ReferenceSettings } from "./reference-settings.tsx";
import type { ReferenceRules } from "../browser-contract.ts";
import { McpSettings } from "./mcp-settings.tsx";
import { DeviceSettings } from "./device-settings.tsx";
import { ProviderSettings, type SignInGuard } from "./provider-settings.tsx";
import { localOwner, personalKey, session } from "./identity.ts";
import { networkPeer } from "./network-scope.ts";
import { spellbook, type SpellLanguage } from "../core/spellbook.ts";
import { frameOpacity, paletteId, spellLanguageId } from "../core/desktop-preferences.ts";
import { palettes, type PaletteId } from "./palettes.ts";
import {
  decodePreference,
  preferenceChanged,
  savePreference,
  setChatBackground,
  useChatBackground,
  setSpellLanguage,
  useSpellLanguage,
} from "./preferences.ts";
import { Kbd, quickBinding, openKeySheet } from "./keys.tsx";
import { panelCommand, quickKey } from "./quick-key.ts";
import {
  memo,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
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
const OPACITY = "apple-pi-frame-opacity";
const DEFAULT_OPACITY = 78;
const opacity = () => decodePreference(localStorage.getItem(personalKey(OPACITY)), frameOpacity, DEFAULT_OPACITY);
const tintFrame = (value: number) => document.documentElement.style.setProperty("--frame-opacity", `${value}%`);
const THEME = "apple-pi-theme";
type Theme = "system" | "light" | "dark";
type NativeTheme = { postMessage: (theme: Theme) => Promise<void> };
const desktop = window as Window & { webkit?: { messageHandlers?: { applePiTheme?: NativeTheme } } };
const nativeTheme = window === window.top ? desktop.webkit?.messageHandlers?.applePiTheme : undefined;
const theme = (): Theme => {
  const chosen = localStorage.getItem(personalKey(THEME));
  return chosen === "light" || chosen === "dark" ? chosen : "system";
};
export const applyTheme = (event?: StorageEvent) => {
  if (event && !preferenceChanged(event, THEME, PALETTE, OPACITY)) return;
  const root = document.documentElement;
  tintFrame(opacity());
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
  nativeTheme?.postMessage(chosen).catch((error: unknown) => console.warn("Could not update window appearance", error));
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

function SavedHosts() {
  if (!showSavedHosts) return null;
  return (
    <section aria-label="Connection">
      <span className="device-origin">{new URL(shareOrigin()).host}</span>
      <div className="device-actions">
        <button type="button" className="btn" onClick={showSavedHosts}>
          Saved hosts
        </button>
        {showBackgroundAlerts && (
          <button type="button" className="btn" onClick={showBackgroundAlerts}>
            Background alerts
          </button>
        )}
      </div>
    </section>
  );
}

function canManageDevices() {
  return (
    !networkPeer &&
    !showSavedHosts &&
    session()?.person.role === "owner" &&
    location.protocol === "http:" &&
    location.hostname === "127.0.0.1"
  );
}

export function settingsSections() {
  return [
    { id: "settings-appearance", label: "Theme, color palette and conversation background", jump: "Theme" },
    { id: "spell-language", label: "Spellbook language", jump: "Spells" },
    { id: "settings-sounds", label: "Notification sounds", jump: "Sounds" },
    {
      id: "settings-desktop",
      label: showBackgroundAlerts ? "Background alerts" : "Desktop notifications",
      jump: "Alerts",
    },
    ...(quickKey ? [{ id: "settings-shortcut", label: "Global shortcut", jump: "Keys" }] : []),
    ...(canManageDevices() ? [{ id: "device-settings", label: "Paired devices and QR pairing", jump: "Devices" }] : []),
    ...(localOwner()
      ? [
          { id: "provider-settings", label: "Model providers", jump: "Providers" },
          { id: "reference-settings", label: "Workspace references and link patterns", jump: "References" },
          { id: "mcp-settings", label: "MCP server connections", jump: "Connections" },
        ]
      : []),
  ];
}

// Jump within the same scroll surface. Never hide or remount an active provider flow.
function jumpToSetting(id: string) {
  const section = document.getElementById(id);
  const heading = section?.querySelector<HTMLElement>("#settings-theme-label, h3");
  if (!section || !heading) return;
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
  section.scrollIntoView({ block: "start" });
}

export function openSettings(id?: string | MouseEvent) {
  const dialog = document.querySelector<HTMLDialogElement>("#settings");
  if (!dialog) return;
  const destination = settingsSections().find((section) => section.id === id);
  dialog.showModal();
  dialog.querySelector(".settings-body")?.scrollTo(0, 0);
  // Host settings mount only after the dialog's opening toggle.
  if (destination && !document.getElementById(destination.id)) dialog.dataset.jump = destination.id;
  else {
    delete dialog.dataset.jump;
    if (destination) jumpToSetting(destination.id);
  }
}

function moveJumpFocus(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) return;
  const buttons = [...event.currentTarget.querySelectorAll("button")].filter(
    (button) => button.getClientRects().length,
  );
  const at = buttons.findIndex((button) => button === event.target);
  if (at < 0) return;
  const next = {
    Home: 0,
    End: buttons.length - 1,
    ArrowLeft: (at + buttons.length - 1) % buttons.length,
    ArrowRight: (at + 1) % buttons.length,
  }[event.key];
  if (next === undefined) return;
  event.preventDefault();
  event.stopPropagation();
  buttons[next]?.focus();
}

function SettingsNavigation() {
  return (
    <nav className="settings-jump" aria-label="Jump to setting" onKeyDown={moveJumpFocus}>
      {settingsSections().map(({ id, jump }) => (
        <button
          key={id}
          type="button"
          className={id === "provider-settings" ? "settings-jump-provider" : undefined}
          aria-controls={id}
          onClick={() => jumpToSetting(id)}
        >
          {jump}
        </button>
      ))}
    </nav>
  );
}

function PaletteSample({ id, mode }: { id: PaletteId; mode?: "light" | "dark" }) {
  return (
    <svg
      className="theme-sample"
      aria-hidden="true"
      style={{ ...palettes[id].tokens, colorScheme: mode } as CSSProperties}
      viewBox="0 0 128 46"
      preserveAspectRatio="none"
    >
      <rect width="128" height="46" fill="var(--bg)" />
      <rect width="36" height="46" fill="var(--bg-2)" />
      <path d="M36 0v46" stroke="var(--line)" />
      <path d="M6 10h19M6 35h14" stroke="var(--fg-3)" strokeWidth="2" />
      <rect x="3" y="17" width="30" height="11" rx="2" fill="var(--select)" />
      <path d="M6 22h23" stroke="var(--ink)" strokeWidth="2" />
      <path d="M46 10h35" stroke="var(--fg)" strokeWidth="4" />
      <path d="M46 19h67M46 24h49" stroke="var(--fg-3)" strokeWidth="2" />
      <path d="M46 35h7" stroke="var(--ok)" strokeWidth="5" />
      <path d="M56 35h7" stroke="var(--attn-mark)" strokeWidth="5" />
      <path d="M66 35h7" stroke="var(--fail)" strokeWidth="5" />
      <rect x="94" y="31" width="24" height="9" rx="2" fill="var(--ink)" />
    </svg>
  );
}

// Native change commits once per drag; React onChange previews each step.
function commitOpacity(input: HTMLInputElement | null) {
  if (!input) return;
  const commit = () => savePreference(OPACITY, input.valueAsNumber);
  input.addEventListener("change", commit);
  return () => input.removeEventListener("change", commit);
}

function FrameOpacity() {
  const [value, setValue] = useState(opacity);
  function preview(next: number) {
    tintFrame(next);
    setValue(next);
  }
  return (
    <div className="frame-opacity">
      <label htmlFor="frame-opacity">Window frame opacity</label>
      <input
        id="frame-opacity"
        ref={commitOpacity}
        type="range"
        min={frameOpacity.minValue ?? 60}
        max={frameOpacity.maxValue ?? 100}
        value={value}
        aria-valuetext={`${value}%`}
        onChange={(event) => preview(event.currentTarget.valueAsNumber)}
      />
      <span>{value}%</span>
      <button
        type="button"
        className="link"
        aria-label="Reset window frame opacity"
        disabled={value === DEFAULT_OPACITY}
        onClick={() => {
          preview(DEFAULT_OPACITY);
          savePreference(OPACITY, DEFAULT_OPACITY);
        }}
      >
        Reset
      </button>
    </div>
  );
}

function PalettePicker({ selected, choose }: { selected: PaletteId; choose: (id: PaletteId) => void }) {
  const [compare, setCompare] = useState(false);
  const [expanded, setExpanded] = useState(false);
  return (
    <div className="palette-picker">
      <div className="settings-palette-head">
        <h3>Color palette</h3>
        <button
          type="button"
          className="btn small palette-disclosure"
          aria-expanded={expanded}
          aria-controls="palette-options"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Hide palettes" : "Change palette"}
        </button>
      </div>
      <div className="palette-current">
        <span className="theme-swatches">
          <PaletteSample id={selected} />
        </span>
        {palettes[selected].name}
      </div>
      <div id="palette-options">
        <div className="palette-tools">
          <button
            type="button"
            className="btn small"
            aria-pressed={compare}
            title="Preview every palette in both light and dark mode"
            onClick={() => setCompare(!compare)}
          >
            Compare previews
          </button>
          <button type="button" className="link" disabled={selected === "apple-pi"} onClick={() => choose("apple-pi")}>
            Reset palette
          </button>
        </div>
        <div className="theme-gallery" role="radiogroup" aria-label="Color palette">
          {paletteId.options.map((id) => {
            const { name } = palettes[id];
            return (
              <label key={id} className="theme-choice">
                <input type="radio" name="palette" value={id} checked={selected === id} onChange={() => choose(id)} />
                <span className="theme-swatches">
                  {compare ? (
                    <>
                      <PaletteSample id={id} mode="light" />
                      <PaletteSample id={id} mode="dark" />
                    </>
                  ) : (
                    <PaletteSample id={id} />
                  )}
                </span>
                <span className="theme-name">{name}</span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}

const languageLabels: Record<SpellLanguage, string> = {
  verbs: "Verbs",
  conversation: "Conversation",
  concepts: "Concepts",
  magic: "Magic",
};

const spellShelves = Map.groupBy(Object.entries(spellbook), ([, spell]) => spell.shelf);

function SpellLanguagePicker() {
  const selected = useSpellLanguage();
  const [exampleId, setExampleId] = useState("second-opinion");
  const example = spellbook[exampleId]!;
  return (
    <section id="spell-language" className="spell-language">
      <h3 id="spell-language-label">Spellbook language</h3>
      <label className="spell-compare">
        <span id="spell-compare-label">Compare names for</span>
        <select
          aria-labelledby="spell-compare-label"
          value={exampleId}
          onChange={(event) => setExampleId(event.target.value)}
        >
          {Array.from(spellShelves, ([shelf, spells]) => (
            <optgroup key={shelf} label={shelf}>
              {spells.map(([id]) => (
                <option key={id} value={id}>
                  {id}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </label>
      <div role="radiogroup" aria-labelledby="spell-language-label">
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
    <section id="settings-shortcut" className="settings-shortcut">
      <h3>Global shortcut</h3>
      <label className="settings-toggle">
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

function AlertPreferences() {
  const { native, permission, ask } = useNotifyPermission();
  return (
    <section id="settings-desktop" className="settings-desktop">
      {showBackgroundAlerts ? (
        <>
          <h3>Background alerts</h3>
          <div className="settings-notifications">
            <p>Get notified on Android when a saved computer needs you, even when the app is in the background.</p>
            <button className="btn" type="button" onClick={showBackgroundAlerts}>
              Manage alerts
            </button>
          </div>
        </>
      ) : (
        <>
          <h3>Desktop notifications</h3>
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
        </>
      )}
    </section>
  );
}

// Only a new rule revision affects the controls, not unrelated host snapshots.
function SettingsDialog({ references }: { references: ReferenceRules | undefined }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const guard: SignInGuard = useRef(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (!open || !modal?.open || !modal.dataset.jump) return;
    jumpToSetting(modal.dataset.jump);
    delete modal.dataset.jump;
  }, [open]);
  function close() {
    const proceed = () => dialog.current?.close();
    if (guard.current) guard.current({ kind: "close", proceed });
    else proceed();
  }
  const background = useChatBackground();
  const [appearance, setAppearance] = useState(theme);
  const [selected, setSelected] = useState(palette);
  useEffect(() => {
    const update = (event: StorageEvent) => {
      if (!preferenceChanged(event, THEME, PALETTE)) return;
      setAppearance(theme());
      setSelected(palette());
    };
    window.addEventListener("storage", update);
    return () => window.removeEventListener("storage", update);
  }, []);
  function choose(id: PaletteId) {
    setPalette(id);
    setSelected(id);
  }
  const sounds = useSoundPreferences();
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
        if (event.target !== event.currentTarget) return;
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open) {
          setAppearance(theme());
          setSelected(palette());
          setPreviewFailed(false);
        }
      }}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        close();
      }}
      onClick={(event) => event.target === dialog.current && close()}
    >
      <header className="settings-head">
        <h2 id="settings-title">Settings</h2>
        <SettingsNavigation />

        <div className="settings-actions">
          <button type="button" className="btn" onClick={openKeySheet} aria-haspopup="dialog">
            Shortcuts
          </button>
          <button type="button" className="btn primary" onClick={close}>
            Done
          </button>
        </div>
      </header>
      <div className="form settings-body">
        <div className="settings-column">
          <SavedHosts />
          <section id="settings-appearance" className="settings-appearance">
            <label className="theme-mode">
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
            {open && document.documentElement.dataset.desktop === "macos" && <FrameOpacity />}
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={background}
                onChange={(event) => setChatBackground(event.target.checked)}
              />
              Show the Nucleus agent behind conversation text
            </label>
            <PalettePicker selected={selected} choose={choose} />
          </section>
          <SpellLanguagePicker />
        </div>
        <div className="settings-column">
          <section id="settings-sounds" className="settings-sounds">
            <h3>Notification sounds</h3>
            <label className="settings-toggle">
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
          <AlertPreferences />
          {quickKey && <QuickPanelSettings />}
          {open && (
            <>
              {canManageDevices() && <DeviceSettings />}
              <ProviderSettings guard={guard} />
              {localOwner() && (
                <>
                  <ReferenceSettings references={references} />
                  <McpSettings />
                </>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

export const Settings = memo(SettingsDialog, (a, b) => a.references?.revision === b.references?.revision);
