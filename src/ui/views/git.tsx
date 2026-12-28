import { gitPatch } from "./git-patch.tsx";
import { useState, type ComponentType } from "react";
import { useBoundProp } from "@json-render/react";
import type { GitRequest, git as schemas } from "../../apps/components/git.ts";
import { AppPanel } from "./app-panel.tsx";
import { framed, requestPanel } from "./panel.ts";
import { useCarried } from "./common.tsx";
import type { Renderers, ViewProps } from "./registry.tsx";

export type GitWidgetProps = {
  request: GitRequest;
  bound?: boolean;
  choose: (value: string | null) => void;
  inspect: (id: string) => void;
};
let Native: ComponentType<GitWidgetProps> | undefined;
// No route from the frame bundle to the host's Git operations, even for reads.
export function provideGit(widget: ComponentType<GitWidgetProps>) {
  Native = widget;
}

function label(request: GitRequest) {
  switch (request.type) {
    case "GitWorkspace":
      return request.props.commit ? `Review commit ${request.props.commit.slice(0, 8)}` : "Open Git workspace";
    case "GitHistory":
      return "Browse Git history";
    case "GitRefs":
      return "Browse branches and tags";
    case "GitCompare":
      return "Review Git changes";
  }
}

function Widget({ request, view }: { request: GitRequest; view: ViewProps<unknown> }) {
  const [panel, setPanel] = useState<GitRequest>();
  const [error, setError] = useState("");
  const [, bind] = useBoundProp<string | null>(
    null,
    view.bindings?.[request.type === "GitCompare" ? "file" : "selected"],
  );
  const press = useCarried(view, "press");
  const choose = (value: string | null) => {
    bind(value);
    void press?.(value);
  };
  const launch = async () => {
    if (!framed) return setPanel(request);
    setError("");
    try {
      const result = await requestPanel("git", request);
      if (result !== undefined) choose(result);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <>
      {Native && request.type !== "GitWorkspace" ? (
        <Native
          request={request}
          bound={!!view.bindings?.selected}
          choose={choose}
          inspect={(commit) => setPanel({ type: "GitWorkspace", props: { commit } })}
        />
      ) : (
        <button className="btn" type="button" aria-haspopup="dialog" onClick={launch}>
          {label(request)}
        </button>
      )}
      {error && (
        <p role="alert" className="view-error">
          {error}
        </p>
      )}
      {panel && <AppPanel kind="git" request={panel} close={() => setPanel(undefined)} />}
    </>
  );
}
export const git: Renderers<typeof schemas> = {
  ...gitPatch,
  GitWorkspace: (view) => <Widget request={{ type: "GitWorkspace", props: view.props }} view={view} />,
  GitHistory: (view) => <Widget request={{ type: "GitHistory", props: view.props }} view={view} />,
  GitRefs: (view) => <Widget request={{ type: "GitRefs", props: view.props }} view={view} />,
  GitCompare: (view) => <Widget request={{ type: "GitCompare", props: view.props }} view={view} />,
};
