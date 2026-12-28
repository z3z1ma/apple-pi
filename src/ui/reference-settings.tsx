import { AddressText } from "./ref-face.tsx";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ReferenceRules } from "../browser-contract.ts";
import type { ReferenceRule } from "../core/reference-rules.ts";
import { resolveWorkObject, validateReferenceRules, workObject } from "../core/work-object.ts";
import { previewReferenceRules, saveReferenceRules } from "./api.ts";
import { ask } from "./controls.tsx";
import "./reference-settings.css";

const blank: ReferenceRule = { example: "", name: "", pattern: "", url: "", description: "" };
const sample = {
  example: "INC-1842",
  name: "Incident",
  pattern: "INC-(?<number>[0-9]+)",
  url: "https://incidents.example.com/incidents/{number}",
  description: "Production incidents",
};

// Generalize only a trailing number repeated once as a complete path segment.
// Never normalize a pasted destination (credentials, queries, etc.) to make it fit.
function infer({ example, url }: ReferenceRule) {
  const match = /^([A-Za-z][\w-]*?)([0-9]+)$/.exec(example);
  const path = url.split("/");
  const number = match?.[2];
  if (!number || path.slice(3).filter((part) => part === number).length !== 1) return;
  path[path.indexOf(number, 3)] = "{number}";
  return { pattern: `${match[1]}(?<number>[0-9]+)`, url: path.join("/") };
}

function initial(rule: ReferenceRule) {
  const object = workObject(rule.example, [rule]);
  if (object?.kind !== "custom") return rule;
  const url = object.url;
  const simple = url && infer({ ...rule, url });
  return simple && simple.pattern === rule.pattern && simple.url === rule.url ? { ...rule, url, pattern: "" } : rule;
}

function propose(base: ReferenceRules, index: number, draft: ReferenceRule, advanced: boolean) {
  const { example, name, url, pattern, description } = draft;
  if (!example || !name || !url || (advanced && !pattern)) return {};
  const clean = {
    example: example.trim(),
    name: name.trim(),
    url: url.trim(),
    pattern: pattern.trim(),
    description: description.trim(),
  };
  const rule = advanced ? clean : infer(clean);
  if (!rule)
    return {
      error:
        "End the shorthand with a number and include it once between slashes or at the end of the path. Otherwise, use a pattern.",
    };
  try {
    const rules = validateReferenceRules(base.rules.toSpliced(index, 1, { ...clean, ...rule }), base.rules);
    return { next: { revision: base.revision, rules } };
  } catch (reason) {
    return { error: reason instanceof Error ? reason.message : "Invalid reference." };
  }
}

type History = Awaited<ReturnType<typeof previewReferenceRules>>;
function HistoryCheck({ next }: { next: ReferenceRules }) {
  const [history, setHistory] = useState<History>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const check = useRef<AbortController>(null);
  useEffect(() => () => check.current?.abort(), []);
  async function run() {
    setError("");
    setPending(true);
    setHistory(undefined);
    check.current = new AbortController();
    try {
      setHistory(await previewReferenceRules(next, check.current.signal));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to check saved references.");
    } finally {
      setPending(false);
    }
  }
  return (
    <div className="reference-check">
      <button type="button" className="btn" disabled={pending} onClick={run}>
        {pending ? "Checking…" : "Check workspace"}
      </button>
      {error && <p role="alert">{error}</p>}
      {history ? (
        <div role="status">
          <p>
            <strong>
              {history.changed} of {history.checked}
            </strong>{" "}
            {history.truncated ? "recent " : ""}references would change.
            <br />
            {history.matched} unique custom {history.matched === 1 ? "object" : "objects"} · {history.ambiguous}{" "}
            ambiguous
          </p>
          {history.examples.map((item) => (
            <div key={item.input}>
              <code>{item.input}</code>
              <p>
                {item.before ?? "Unmatched"} → {item.after ?? "Unmatched"}
              </p>
            </div>
          ))}
        </div>
      ) : (
        !pending && <p>Preview changes to links, citations and observation subjects.</p>
      )}
    </div>
  );
}

function Match({ value, rules, expected }: { value: string; rules: ReferenceRule[]; expected?: string }) {
  const match = resolveWorkObject(value, rules);
  if (match === "ambiguous") return <p>Multiple rules match. This reference won’t resolve.</p>;
  if (!match) return <p>No match. Try a shorthand or its full URL.</p>;
  return (
    <div className="reference-match">
      {expected && (match.kind !== "custom" || match.name !== expected) && <p>Matches another reference</p>}
      <strong>
        {match.name ?? match.kind} · <code>{match.label}</code>
      </strong>
      <dl>
        <dt>{match.url === match.id ? "ID & location" : "ID"}</dt>
        <dd>
          <code>
            <AddressText value={match.id} />
          </code>
        </dd>
        {match.url && match.url !== match.id && (
          <>
            <dt>Location</dt>
            <dd>
              <code>
                <AddressText value={match.url} />
              </code>
            </dd>
          </>
        )}
      </dl>
    </div>
  );
}

const examples = {
  npm: "npm:@types/node@22.0.0",
  CVE: "CVE-2021-44228",
  RFC: "rfc:9110",
  "GitHub job": "https://github.com/acme/app/actions/runs/123/job/456",
  Linear: "https://linear.app/acme/issue/ENG-42/fix-login",
};

function Discover({ current }: { current: ReferenceRules | undefined }) {
  const [value, setValue] = useState("");
  return (
    <div className="reference-discover">
      <label>
        Try a shorthand or URL
        <input
          type="text"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={examples.npm}
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <div className="reference-examples">
        Built-ins
        {Object.entries(examples).map(([name, example]) => (
          <button
            key={name}
            type="button"
            className="link"
            title={example}
            aria-label={`Try ${name}: ${example}`}
            onClick={() => setValue(example)}
          >
            {name}
          </button>
        ))}
      </div>
      <div role="status">
        {value.length > 4096 ? (
          <p>Too long to preview. Try a shorter URL.</p>
        ) : (
          value.trim() && <Match value={value} rules={current?.rules ?? []} />
        )}
      </div>
    </div>
  );
}

function Preview({
  draft,
  index,
  proposal,
}: {
  draft: ReferenceRule;
  index: number;
  proposal: ReturnType<typeof propose>;
}) {
  const [test, setTest] = useState("");
  const { next, error } = proposal;
  return (
    <div className="reference-preview">
      <label>
        Try a shorthand or URL
        <input
          type="text"
          maxLength={1024}
          onKeyDown={(e) => {
            if (e.key === "Enter") e.preventDefault();
          }}
          value={test}
          placeholder={draft.example || sample.example}
          onChange={(e) => setTest(e.target.value)}
        />
      </label>
      <div role="status">
        {error && <p className="reference-error">{error}</p>}
        {!error && !next && <p>Enter a name, shorthand and destination to see the match.</p>}
        {next && <Match value={test || draft.example} rules={next.rules} expected={next.rules[index]!.name} />}
      </div>
      {next && <HistoryCheck key={JSON.stringify(next)} next={next} />}
    </div>
  );
}

type FieldsProps = {
  draft: ReferenceRule;
  change: (draft: ReferenceRule) => void;
  advanced: boolean;
  customize: () => void;
};
function Fields({ draft, change, advanced, customize }: FieldsProps) {
  const pattern = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (advanced) pattern.current?.focus();
  }, [advanced]);
  function input(key: keyof ReferenceRule, maxLength: number, placeholder = sample[key]) {
    return (
      <input
        type="text"
        ref={key === "pattern" ? pattern : undefined}
        value={draft[key]}
        maxLength={maxLength}
        required={key !== "description"}
        placeholder={placeholder}
        onChange={(e) => change({ ...draft, [key]: e.target.value })}
      />
    );
  }
  return (
    <div className="reference-fields">
      <div className="reference-pair">
        <label>Example shorthand{input("example", 128)}</label>
        <label>Name{input("name", 64)}</label>
      </div>
      {advanced && <label>Pattern · named RE2 groups{input("pattern", 256)}</label>}
      <label>
        {advanced ? "URL template" : "Destination for this example"}
        {input("url", 512, advanced ? sample.url : sample.url.replace("{number}", "1842"))}
      </label>
      {advanced ? (
        <p>
          Start with a fixed prefix. Use each group once as a path segment, like <code>{"/{number}"}</code>.
        </p>
      ) : (
        <div>
          <p>Keep the prefix and vary the final number.</p>
          <button type="button" className="link" onClick={customize}>
            Customize pattern
          </button>
        </div>
      )}
      <label>Description for agents (optional){input("description", 512)}</label>
    </div>
  );
}

function sameRule(a: ReferenceRule, b: ReferenceRule) {
  return (
    a.name === b.name &&
    a.example === b.example &&
    a.pattern === b.pattern &&
    a.url === b.url &&
    a.description === b.description
  );
}
function modified(
  draft: ReferenceRule,
  original: ReferenceRule | undefined,
  next: ReferenceRules | undefined,
  index: number,
) {
  return !sameRule(next?.rules[index] ?? draft, original ?? blank);
}

type EditorProps = {
  base: ReferenceRules;
  index: number;
  stale: boolean;
  reapply: (() => void) | undefined;
  close: () => void;
  saved: (result: ReferenceRules, index: number) => void;
};
function Editor({ base, index, stale, reapply, close, saved }: EditorProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const original = base.rules[index];
  const [start] = useState(() => (original ? initial(original) : blank));
  const [draft, change] = useState(start);
  const [advanced, setAdvanced] = useState(!!start.pattern);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const proposal = propose(base, index, draft, advanced);
  const dirty = modified(draft, original, proposal.next, index);
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  useLayoutEffect(() => dialog.current!.showModal(), []);
  useLayoutEffect(() => {
    if (error) dialog.current?.querySelector<HTMLElement>(".reference-save-error")?.focus();
  }, [error]);
  function customize() {
    change({ ...draft, ...infer({ ...draft, example: draft.example.trim(), url: draft.url.trim() }) });
    setAdvanced(true);
  }
  async function dismiss() {
    if (busy) return;
    if (
      dirty &&
      !(await ask("Discard reference changes?", "This closes the editor and discards your draft.", "Discard"))
    )
      return;
    dialog.current?.close();
  }
  const blocked = busy || stale;
  async function commit(next: ReferenceRules, focus = index) {
    if (blocked) return;
    setError("");
    setBusy(true);
    try {
      const result = await saveReferenceRules(next);
      dialog.current?.close();
      saved(result, focus);
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : "Could not confirm this change. Check the workspace before retrying.",
      );
      setBusy(false);
    }
  }
  async function remove() {
    if (
      original &&
      (await ask(
        `Remove ${original.name}?`,
        "This rule will stop matching across the workspace. Saved text stays intact. Any edits here will be discarded.",
        "Remove",
      ))
    )
      await commit({ ...base, rules: base.rules.toSpliced(index, 1) }, -1);
  }
  return (
    <dialog
      className="reference-editor"
      ref={dialog}
      aria-labelledby="reference-title"
      onClose={close}
      onCancel={(e) => {
        e.preventDefault();
        void dismiss();
      }}
    >
      <form
        className="form"
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        onSubmit={(e) => {
          e.preventDefault();
          if (proposal.next && dirty) void commit(proposal.next);
        }}
      >
        <div>
          <h2 id="reference-title">{original ? "Edit reference" : "Add reference"}</h2>
          <p>Shared with everyone and their agents. Only exact HTTPS addresses match. Don’t include secrets.</p>
        </div>
        <fieldset disabled={busy}>
          <Fields
            draft={draft}
            change={(value) => {
              change(value);
              setError("");
            }}
            advanced={advanced}
            customize={customize}
          />
          {stale ? (
            <div className="reference-preview">
              <p role="alert">References changed elsewhere.</p>
              {reapply ? (
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    setError("");
                    reapply();
                  }}
                >
                  Recheck draft with latest rules
                </button>
              ) : (
                <p>
                  This rule changed or was removed. Copy your edits before closing, then reopen to see the latest
                  version.
                </p>
              )}
            </div>
          ) : (
            <Preview draft={draft} index={index} proposal={proposal} />
          )}
        </fieldset>
        {error && (
          <p className="reference-save-error" role="alert" tabIndex={-1}>
            {error}
          </p>
        )}
        <div className="row">
          {original && (
            <button type="button" className="btn" disabled={blocked} onClick={remove}>
              Remove…
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={dismiss}>
            Cancel
          </button>
          <button type="submit" className="btn primary" disabled={blocked || !proposal.next || !dirty}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

type Editing = { base: ReferenceRules; index: number };

// Never overwrite an intervening edit. If only other rules changed we can
// safely preview the draft again against the latest workspace revision.
function reapplyDraft(current: ReferenceRules | undefined, { base, index }: Editing, edit: (editing: Editing) => void) {
  if (!current) return;
  const original = base.rules[index];
  const target = original ? current.rules.findIndex((rule) => sameRule(rule, original)) : current.rules.length;
  return target < 0 ? undefined : () => edit({ base: current, index: target });
}

export function ReferenceSettings({ references }: { references: ReferenceRules | undefined }) {
  const [editing, edit] = useState<Editing>();
  const [saved, setSaved] = useState<ReferenceRules>();
  const [focus, setFocus] = useState("");
  const current = saved && saved.revision > (references?.revision ?? -1) ? saved : references;
  useLayoutEffect(() => {
    if (!focus || editing) return;
    document.getElementById(focus)?.focus();
    setFocus("");
  }, [focus, editing]);
  return (
    <section id="reference-settings" aria-labelledby="reference-heading">
      <h3 id="reference-heading">References</h3>
      <p>Apple Pi groups citations by ID, not by location. This preview runs locally.</p>
      <Discover current={current} />
      <div className="reference-head">
        <strong>Custom rules</strong>
        <button
          id="reference-add"
          type="button"
          className="btn small"
          aria-haspopup="dialog"
          disabled={!current}
          onClick={() => current && edit({ base: current, index: current.rules.length })}
        >
          Add reference
        </button>
      </div>
      <p>
        {current ? (
          <>
            Map a shorthand like <code>INC-1842</code> to a URL for everyone in this workspace.
          </>
        ) : (
          "Custom rules unavailable. Preview shows only built-ins."
        )}
      </p>
      {current?.rules.map((rule, index) => (
        <div className="reference-head" key={rule.name}>
          <div>
            <strong>{rule.name}</strong> · <code>{rule.example}</code>
            <p className="reference-template">
              <code>
                <AddressText value={rule.url} />
              </code>
            </p>
            {workObject(rule.example, current.rules)?.kind !== "custom" && (
              <p className="reference-error">A built-in reference takes precedence over this example.</p>
            )}
          </div>
          <button
            id={`reference-edit-${index}`}
            type="button"
            className="btn small"
            aria-label={`Edit ${rule.name}`}
            aria-haspopup="dialog"
            onClick={() => edit({ base: current, index })}
          >
            Edit
          </button>
        </div>
      ))}
      {editing && (
        <Editor
          {...editing}
          stale={editing.base.revision !== current?.revision}
          reapply={reapplyDraft(current, editing, edit)}
          close={() => edit(undefined)}
          saved={(result, index) => {
            setSaved(result);
            setFocus(index < 0 ? "reference-add" : `reference-edit-${index}`);
          }}
        />
      )}
    </section>
  );
}
