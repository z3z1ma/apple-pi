import "@fontsource-variable/geist/wght.css";
import "@fontsource-variable/geist-mono/wght.css";
import "./tokens.css";
import "./base.css";
import { useState, useLayoutEffect, useRef } from "react";
import { createRoot } from "react-dom/client";
import { Mark, HumanMark } from "./marks.tsx";
import { UsageVisuals, type UsageMetric } from "./usage-visuals.tsx";
import type { UsageHistory } from "../core/usage-history.ts";
import "./design-reference.css";

function history(sample: string): UsageHistory {
  const stress = sample === "Stress";
  const names =
    sample === "Empty"
      ? []
      : ["Ada", "Noor", "Finn", stress ? "Reconciliation–" + "北".repeat(40) : "Sage", "Kai", "Luz", "Remy"];
  const counts = [13, 5, 8, 21, 3, 7, 11].map((n) => (stress ? n * 123456 : n));
  function measure(n: number) {
    return {
      responses: n,
      cost: n * 0.125,
      unknownCost: stress ? n / 8 : 0,
      input: n * 625,
      output: n * 90,
      cacheRead: n * 2070,
      cacheWrite: 0,
      unknownTokens: stress ? n / 8 : 0,
      dispatches: n,
      errors: 0,
      contextSum: 0,
      contextMax: null,
    };
  }
  const rows = names.map((label, i) => ({ label, key: label, ...measure(counts[i]!) }));
  const daily = rows.map((row, i) => ({ ...row, key: `2026-06-0${i + 1}` }));
  return {
    asOf: "2026-06-07",
    since: "2026-06-01",
    group: "agent",
    sampleLimit: null,
    responseLimited: false,
    dispatchLimited: false,
    omittedGroups: 0,
    rows,
    daily,
    total: measure(rows.reduce((sum, row) => sum + row.responses, 0)),
    coordination: {
      limited: false,
      limit: null,
      runs: 0,
      open: 0,
      aborted: 0,
      peer: 0,
      watcher: 0,
      noTool: 0,
      peerOrWatcherNoTool: 0,
      unclassified: 0,
    },
  };
}

const states = ["Inferring", "Waiting", "Needs you", "Settled"] as const;
function Signals() {
  const [selected, choose] = useState(1);
  return (
    <section className="signals" aria-label="Selection and attention">
      {states.map((state, i) => (
        <button key={state} className="row" aria-current={selected === i} onClick={() => choose(i)}>
          <Mark
            name={["Ada", "Noor", "Finn", "Sage"][i]!}
            size="sm"
            ring={(["inferring", "waiting", null, "settled"] as const)[i]!}
            needs={i === 2}
          />
          {state}
        </button>
      ))}
      <span>
        <HumanMark size="sm" />
        Human
      </span>
    </section>
  );
}

function Sheet({ width, compact, sample }: { width: number; compact: boolean; sample: string }) {
  const [metric, setMetric] = useState<UsageMetric>("cost");
  const [actual, measure] = useState(0);
  const pane = useRef<HTMLDivElement>(null);
  const find = useRef<HTMLSelectElement>(null);
  const data = history(sample);
  const [key, choose] = useState("");
  const row = data.rows.find((r) => r.key === key);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => measure(Math.floor(entry!.contentRect.width)));
    observer.observe(pane.current!);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={pane} className="specimen" data-compact={compact} style={{ width }}>
      <p className="label">
        {compact ? "Spacing study" : "Current"} · {actual}px
      </p>
      <Signals />
      <UsageVisuals
        data={data}
        state={undefined}
        metric={metric}
        setMetric={setMetric}
        onInspect={(item) => {
          choose(item?.key ?? "");
          find.current?.focus();
        }}
      />
      <div className="tools">
        <select ref={find} aria-label="Find agent" value={key} onChange={(e) => choose(e.target.value)}>
          <option value="">Find agent</option>
          {data.rows.map((r) => (
            <option key={r.key}>{r.label}</option>
          ))}
        </select>
        {row && (
          <output>
            {row.label} · {row.responses.toLocaleString()} responses · {row.output.toLocaleString()} output tokens
          </output>
        )}
      </div>
    </div>
  );
}
function Reference() {
  const [limit, setLimit] = useState(1200);
  const sheets = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) =>
      setLimit(Math.max(240, Math.min(1200, Math.floor(entry!.contentRect.width)))),
    );
    observer.observe(sheets.current!);
    return () => observer.disconnect();
  }, []);
  const [width, resize] = useState(960);
  const [compare, toggle] = useState(false);
  const [sample, populate] = useState("Typical");
  const css = getComputedStyle(document.documentElement);
  return (
    <>
      <header>
        <h1>
          Apple Pi <span>/ Design reference</span>
        </h1>
        <div className="tools">
          <label>
            Pane{" "}
            <input
              type="range"
              min="240"
              max={limit}
              step="1"
              value={Math.min(limit, width)}
              onChange={(e) => resize(+e.target.value)}
            />
            <output>{Math.min(limit, width)}px</output>
          </label>
          <select aria-label="Sample" value={sample} onChange={(e) => populate(e.target.value)}>
            <option>Typical</option>
            <option>Stress</option>
            <option>Empty</option>
          </select>
          <select aria-label="Theme" onChange={(e) => (document.documentElement.dataset.theme = e.target.value)}>
            <option value="auto">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
          <button className="btn" aria-pressed={compare} onClick={() => toggle(!compare)}>
            Compare spacing
          </button>
        </div>
      </header>
      <p>
        Select a mark, then press Tab. The ink edge stays on the selection. A ring shows activity; the amber dot asks
        for you. Usage data is synthetic.
      </p>
      <details>
        <summary>Type, spacing and control geometry</summary>
        <div className="tools">
          {["sans-s", "sans", "sans-l", "mono-s", "mono", "mono-l", "display"].map((role) => (
            <span
              key={role}
              style={{
                fontSize: `var(--${role})`,
                fontFamily: role.startsWith("mono") ? "var(--f-mono)" : "var(--f-sans)",
              }}
            >
              {role} {css.getPropertyValue("--" + role)}
            </span>
          ))}
        </div>
        <div className="tools">
          {["s1", "s2", "s3", "s4", "s5", "s6", "icon-label-gap", "control-height", "control-radius"].map((role) => (
            <code key={role}>
              <i style={{ width: `var(--${role})` }} />
              {role} {css.getPropertyValue("--" + role)}
            </code>
          ))}
        </div>
      </details>
      {compare && (
        <p>Study: reduce s3, s4 and s5 by one step. Panes stack when the pair won’t fit; labels show actual width.</p>
      )}
      <div className="sheets" ref={sheets}>
        <Sheet sample={sample} key={sample} width={width} compact={false} />
        {compare && <Sheet sample={sample} key={"study" + sample} width={width} compact />}
      </div>
    </>
  );
}
createRoot(document.querySelector("main")!).render(<Reference />);
