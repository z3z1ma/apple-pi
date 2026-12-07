import { useContext, useState } from "react";
import { useBoundProp } from "@json-render/react";
import type { z } from "zod";
import type { review as schemas } from "../../instruments/components/review.ts";
import { clock } from "../api.ts";
import { Output } from "../trajectory.tsx";
import { RefChip } from "../words.tsx";
import { useView, within } from "./host.tsx";
import { Loaded } from "./inputs.tsx";
import type { Renderers } from "./registry.tsx";
import { CommandOutput } from "./review-code.tsx";
import { Diff, Files, PatchFiles } from "./review-diff.tsx";
import { Compare, Picture } from "./review-image.tsx";
import { draftOf, useReview } from "./review-lines.tsx";

// ---------- the review strip ----------

// The human's draft comments, then what they sent from this revision of the view, as the host recorded it.
function ReviewStrip() {
  const { dir, draft, attach, open } = useView();
  const { revision } = useContext(Loaded);
  const { review, drafts, sent, set, remove } = useReview(dir);
  const count = drafts.length;
  const reviews = sent.filter((m) => m.refs.some((ref) => ref.endsWith(`@${revision}`))).map((m) => ({ ...m, places: m.refs.filter((ref) => ref.includes("#")).length }));
  return (
    <section className="rv-strip" aria-label="Your review">
      <header className="rv-strip-head">
        <span className="label">Your review</span>
        <span className="rv-fact">{count ? `${count} ${count === 1 ? "comment" : "comments"} · drafts, not sent` : "no drafts"}</span>
      </header>
      {count ? (
        <ol className="rv-list">
          {drafts.map((c) => (
            <li key={c.id}>
              <button className="rv-jump" onClick={() => set((r) => ({ ...r, focus: { id: c.id, at: Date.now() } }))}>
                <span className="rv-at">{c.label}</span>
                <span className="rv-text">{c.text}</span>
              </button>
              <button className="rv-remove" aria-label={`Remove your comment on ${c.label}`} onClick={() => remove(c.id)}>
                ×
              </button>
            </li>
          ))}
        </ol>
      ) : (
        <p className="rv-says">
          Pick lines or a region and press <span className="kbd">c</span> to comment.
        </p>
      )}
      <button
        className="btn primary"
        disabled={!count}
        onClick={() => {
          drafts.forEach((c) => attach(c.ref));
          draft(draftOf(drafts));
          set((r) => ({ ...r, drafted: true }));
        }}
      >
        Draft review
      </button>
      <p className="rv-says">{review.drafted && count ? "In the composer as one message, each place as a reference. Only your Send records it." : "Puts every comment in the composer as one message. Only your Send records it."}</p>
      {reviews.map((m) => (
        <p key={m.id} className="rv-sent-line">
          <button className="rv-seal" title={`Host record: message ${m.id}`} onClick={() => open(`message:${m.id}`)}>
            sent · m{m.id}
          </button>
          <span className="rv-fact">
            {m.places} {m.places === 1 ? "place" : "places"} · {clock(m.at)}
          </span>
        </p>
      ))}
    </section>
  );
}

// ---------- tests ----------

type Suite = z.infer<typeof schemas.TestResults.props>["suites"][number];

const duration = (ms: number) => (ms < 10 ? `${ms.toFixed(2)}ms` : ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(1)}s`);

function SuiteView({ suite }: { suite: Suite }) {
  const [open, setOpen] = useState(false);
  const failed = suite.cases.filter((c) => c.status === "fail");
  const rest = suite.cases.filter((c) => c.status !== "fail");
  const row = (c: Suite["cases"][number], i: number) => (
    <div key={i} className="rv-case" data-status={c.status}>
      <p className="rv-case-line">
        <span className="rv-status">{c.status}</span>
        <span className="rv-case-name">{c.name}</span>
        {c.ms !== undefined && <span className="rv-fact">{duration(c.ms)}</span>}
        {c.ref && <RefChip value={c.ref} />}
      </p>
      {c.failure && <Output value={c.failure} head />}
    </div>
  );
  return (
    <div className="rv-suite">
      <p className="rv-suite-head">
        <b>{suite.name}</b>
        <span className="rv-fact">
          {suite.cases.length} {suite.cases.length === 1 ? "case" : "cases"}
          {failed.length > 0 && <span className="rv-failed"> · {failed.length} failed</span>}
        </span>
      </p>
      {failed.map(row)}
      {rest.length > 0 &&
        (open ? (
          rest.map(row)
        ) : (
          <button className="rv-more" onClick={() => setOpen(true)}>
            {[["pass", "passed"], ["skip", "skipped"]].map(([s, w]) => rest.filter((c) => c.status === s).length && `${rest.filter((c) => c.status === s).length} ${w}`).filter(Boolean).join(" · ")} · show
          </button>
        ))}
    </div>
  );
}

function Tests({ suites }: { suites: Suite[] }) {
  const cases = suites.flatMap((s) => s.cases);
  const count = (status: string) => cases.filter((c) => c.status === status).length;
  const total = cases.reduce((t, c) => t + (c.ms ?? 0), 0);
  return (
    <section className="rv-tests" aria-label="Test results">
      <p className="rv-tests-sum">
        <span>
          <b>{count("pass")}</b> passed
        </span>
        <span className={count("fail") ? "rv-failed" : ""}>
          <b>{count("fail")}</b> failed
        </span>
        {count("skip") > 0 && (
          <span>
            <b>{count("skip")}</b> skipped
          </span>
        )}
        {total > 0 && <span>{duration(total)}</span>}
        <span className="rv-fact">as the agent reports</span>
      </p>
      {suites.map((s, i) => (
        <SuiteView key={i} suite={s} />
      ))}
    </section>
  );
}

export const review: Renderers<typeof schemas> = {
  Diff: ({ props, bindings }) => {
    const [file, setFile] = useBoundProp<string | null>(props.file ?? null, bindings?.file);
    return <Diff path={props.path} before={props.before} after={props.after} file={file ?? null} setFile={setFile} annotations={props.annotations ?? []} layout={props.layout ?? "unified"} />;
  },
  FileTree: ({ props, bindings }) => {
    const { dir } = useView();
    const [selected, setSelected] = useBoundProp<string | null>(props.selected ?? null, bindings?.selected);
    const select = (path: string | null) => setSelected(path);
    if (props.patch) return <PatchFiles patch={within(dir, props.patch)} selected={selected ?? null} onSelect={select} />;
    return <Files items={props.files ?? []} selected={selected ?? null} onSelect={select} />;
  },
  Review: () => <ReviewStrip />,
  Output: ({ props }) => <CommandOutput agent={props.agent} command={props.command} filter={props.filter} />,
  TestResults: ({ props }) => <Tests suites={props.suites} />,
  Image: ({ props }) => <Picture path={props.path} />,
  ImageCompare: ({ props }) => <Compare before={props.before} after={props.after} layout={props.layout ?? "side"} />,
};
