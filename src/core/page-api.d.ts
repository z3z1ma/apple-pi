// Also embedded in the standalone HTML app declarations. Keep this file import-free.
export type FrameIdentity = { path: string; revision: string; owner: string | null; task: number | null; dir: string };

export interface AppBadge {
  label: string;
  count?: number;
  progress?: number;
  status?: "active" | "error";
}
export type DayPlan =
  | null
  | { every: number }
  | { every: number; from: string; to: string; outside?: number | null }
  | { times: string[] };
export type AppSchedule = { weekdays: DayPlan; weekends: DayPlan };
export type AppField = { key: string; label: string; description?: string | undefined } & (
  | {
      type: "picker";
      default: string;
      action: string;
      dependsOn?: string[] | undefined;
      manual?: boolean | undefined;
      setup?: boolean | undefined;
    }
  | { type: "boolean"; default: boolean }
  | { type: "text"; default: string }
  | { type: "number"; default: number; min: number; max: number }
  | { type: "choice"; default: string; options: { value: string; label: string }[] }
);
export interface AppSettingsSpec {
  fields: AppField[];
  schedule?: AppSchedule;
  every?: number;
  error?: string;
}
export interface AppSettings {
  spec: AppSettingsSpec;
  values: Record<string, string | number | boolean>;
  schedule?: AppSchedule;
  revision: number;
  timeZone: string;
  scheduleLabel?: string;
  next?: number;
}
export interface AppMetadata {
  settings?: AppSettingsSpec;
  appId?: string;
  title?: string;
  icon?: string;
  badge?: AppBadge;
  worker?: WorkerSpec;
}
export interface WorkerSpec {
  /** Per-run deadline in milliseconds. Defaults to ten minutes. */
  timeout?: number;
  every?: number;
  startup: boolean;
  manual: boolean;
  file?: string;
  on?: Record<string, unknown>;
  error?: string;
}
export interface WorkerTarget {
  appId: string;
  path: string;
  task?: number;
  revision: string;
}
export interface WorkerEvent {
  type: "startup" | "manual" | "schedule" | "event" | "file";
  id: number;
  data?: unknown;
}
export interface WorkerRun {
  revision: string;
  id: number;
  type: WorkerEvent["type"];
  status: "queued" | "running" | "completed" | "failed" | "stopped" | "interrupted";
  queued: number;
  started?: number;
  finished?: number;
  error?: string;
}
export interface WorkerInfo extends WorkerTarget {
  settings?: AppSettingsSpec;
  schedule?: AppSchedule;
  owner: string;
  spec: WorkerSpec;
  paused: boolean;
  queued: number;
  next?: number;
  running?: WorkerRun;
  last?: WorkerRun;
  error?: string;
}
export type WorkerAction = "enable" | "pause" | "resume" | "disable" | "stop" | "run" | "inspect";
export interface WorkerResult {
  worker?: WorkerInfo;
  runs?: WorkerRun[];
  code?: string;
  id?: number;
}
export type AppMutation = { key: string; expected?: number | null | undefined } & (
  | { value: unknown }
  | { remove: true }
  | { expected: number | null }
);

// Up to 32 sections and 500 items total. Text is nonblank and at most 256 UTF-16 units;
// ids are unique across sections. selected names an item; count is a nonnegative safe integer.
export interface AppSidebar {
  selected?: string;
  sections: { title?: string; items: { id: string; label: string; count?: number }[] }[];
}

// An act a view proposes: one call of a host operation by the human, done only when the human commits it, or at once when
// the human lets this revision act directly. element and event name the component and the value its event carried.
export type Proposal = {
  task: number | null;
  path: string;
  revision: string;
  operation: string;
  params: Record<string, unknown>;
  element?: string;
  event?: unknown;
  direct?: boolean;
};
// An act on this page: pending until the human commits it, then recorded with the record it made, or refused with the host's words.
export type Act = Proposal & {
  id: string;
  status: "pending" | "recorded" | "refused";
  record?: string;
  refusal?: string;
};

// Stable fields of the host snapshot, not the UI's internal rendering details.
export interface PageState {
  host: { id: string; hostname: string; state_dir: string };
  cwd: string;
  model: string;
  trajectories: { id: string; name: string; state: "running" | "idle"; purpose: string | null; cost: number }[];
  tasks: {
    id: number;
    title: string;
    dir: string;
    status: "draft" | "ready" | "blocked" | "closed";
    participants: { id: string; name: string; focused: number }[];
  }[];
  elicitations?: { id: number }[];
  consultations?: { id: number }[];
  commands: { id: number; command: string }[];
  terminals: { id: string; cwd: string }[];
  views: (AppMetadata & { path: string; revision: string; agent: string })[];
  appWorkers?: WorkerInfo[];
}

interface FileValues {
  text: string;
  lines: string[];
  json: unknown;
  jsonl: unknown[];
  csv: Record<string, string>[];
  markdown: {
    meta: Record<string, unknown>;
    body: string;
    sections: { level: number; heading: string; line: number; end: number; text: string }[];
  };
}
type Format = keyof FileValues | undefined;
type FileValue<F> = F extends keyof FileValues ? FileValues[F] : unknown;
type FileRow<F> = {
  path: string;
  name: string;
  revision: string;
  modified: string;
  ref: string;
} & (F extends "markdown" ? FileValues[F] : { value: FileValue<F> });
type TerminalRequest =
  | { cwd?: string; input?: string; id?: never; close?: never }
  | { id: string; input?: string; cwd?: never; close?: never }
  | { id: string; close: true; cwd?: never; input?: never };
type Component<C> = { type: C; props?: Record<string, unknown> };
type RenderSpec<C> =
  | (Component<C> & { on?: Record<string, (value: unknown) => void> })
  | {
      root: string;
      elements: Record<string, Component<C> & Record<string, unknown>>;
      state?: Record<string, unknown>;
      to?: string[];
    };

export type AgentSelection = { id: string; name: string };
export type PatchSelection = { file: string; side: "old" | "new"; start: number; end: number };
export type TextAttachment = { name: string; text: string };
export interface PatchOptions {
  attachment?: TextAttachment;
  title?: string;
  review?: boolean;
  files: {
    path: string;
    previousPath?: string | null;
    status: string;
    additions: number;
    deletions: number;
    patch: string | null;
  }[];
  file?: string | null;
  line?: number | null;
  side?: "old" | "new";
  layout?: "unified" | "split";
  annotations?: { path?: string; side?: "old" | "new"; line?: number; re?: string; text: string; author?: string }[];
}
export interface MenuOptions {
  label: string;
  target?: HTMLElement;
  items: readonly {
    label: string;
    detail?: string;
    separate?: boolean;
    disabled?: boolean;
    run(): unknown;
  }[];
}
export interface PageKit<Proposals = Record<string, Record<string, unknown>>, ComponentName = string> {
  readonly app: {
    identity(): Promise<WorkerTarget>;
    settings(): Promise<AppSettings>;
    openSettings(): void;
    options(
      key: string,
      load: (
        values: Record<string, string>,
      ) => { value: string; label: string }[] | Promise<{ value: string; label: string }[]>,
    ): () => void;
    onSettings(callback: (settings: AppSettings) => unknown): () => void;
    setBadge(badge: AppBadge | null): Promise<void>;
    resume(): Promise<unknown>;
    remember(value: unknown, label?: string): Promise<void>;
    sidebar(
      spec: AppSidebar,
      select: (id: string) => unknown,
      onVisibilityChange?: (visible: boolean) => void,
    ): () => void;
    state: {
      get<T = unknown>(key: string): Promise<T | undefined>;
      read<T = unknown>(key: string): Promise<{ value: T; revision: number } | { value?: undefined; revision: null }>;
      set(key: string, value: unknown, expected?: number | null): Promise<number>;
      remove(key: string, expected?: number | null): Promise<void>;
      transaction(edits: AppMutation[]): Promise<(number | null)[]>;
      watch<T = unknown>(
        key: string,
        listener: (value: T | undefined, revision: number | null) => unknown,
        onError?: (error: unknown) => void,
      ): () => void;
    };
  };
  readonly worker: {
    run(data?: unknown): Promise<{ id: number }>;
    status(): Promise<Omit<WorkerResult, "code" | "id">>;
  };
  readonly view: FrameIdentity;
  readonly theme: "light" | "dark";
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  sql(query: string, params?: (string | number | null)[]): Promise<Record<string, unknown>[]>;
  file(path: string): Promise<unknown>;
  file<F extends Format>(path: string, as: F): Promise<FileValue<F>>;
  files(glob: string): Promise<FileRow<undefined>[]>;
  files<F extends Format>(glob: string, as: F): Promise<FileRow<F>[]>;
  run(command: string, args?: (string | number | null)[], input?: unknown): Promise<unknown>;
  terminal(
    request?: TerminalRequest,
  ): Promise<{ id: string; screen: string; rows: number; cols: number; closed: boolean }>;
  state(): Promise<PageState | null>;
  acts(): Promise<Act[]>;
  onChange(fn: () => unknown): void;
  /** From a user gesture, choose an existing agent without sending a message. */
  pickAgent(options: { label: string; selected?: string }): Promise<AgentSelection | null>;
  draft(text: string, options?: { refs?: string[]; to?: string[] }): void;
  propose<K extends keyof Proposals>(
    operation: K,
    params: Proposals[K],
    more?: { element?: string; event?: unknown },
  ): Promise<string | null>;
  withdraw: (id: string) => void;
  open: (ref: string) => void;
  attach: {
    (ref: string): void;
    (file: TextAttachment): Promise<boolean>;
  };
  render(node: Element, spec: RenderSpec<ComponentName> | null): void;
  patch(options: PatchOptions): Promise<PatchSelection | undefined>;
  menu(event: MouseEvent | KeyboardEvent, options: MenuOptions): void;
  modal(options: { title: string; body: Node | string; footer?: Node | string; wide?: boolean }): HTMLDialogElement;
}
