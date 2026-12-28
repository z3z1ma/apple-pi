import { useContext, useState, useEffect } from "react";
import { launchRoot, useViewRoot, ViewRoot } from "../view-root.ts";
import { Workspace } from "./host.tsx";
import type { GitWidgetProps } from "./git.tsx";
import { GitBrowse } from "./git-browse.tsx";
import { GitComparison } from "./git-comparison.tsx";

function Selection({ request, choose, inspect, bound }: GitWidgetProps) {
  const selected =
    request.type === "GitHistory" || request.type === "GitRefs" ? (request.props.selected ?? null) : null;
  const [local, setLocal] = useState<string | null>(selected);
  useEffect(() => setLocal(selected), [selected]);
  const select = (value: string | null) => {
    setLocal(value);
    choose(value);
  };
  if (request.type === "GitWorkspace") return null;
  if (request.type === "GitCompare") return <GitComparison {...request.props} choose={select} />;
  return (
    <GitBrowse
      type={request.type}
      revision={request.type === "GitHistory" ? (request.props.revision ?? undefined) : undefined}
      selected={bound ? selected : local}
      choose={select}
      inspect={inspect}
    />
  );
}

export function GitNative(props: GitWidgetProps) {
  const state = useContext(Workspace).state;
  const root = useViewRoot() || launchRoot(state);
  const { request } = props;

  const revision = request.type === "GitHistory" ? request.props.revision : null;
  if (!root) return <p role="status">Waiting for the current project…</p>;
  return (
    <ViewRoot.Provider value={root}>
      <Selection key={JSON.stringify([root, request.type, revision])} {...props} />
    </ViewRoot.Provider>
  );
}
