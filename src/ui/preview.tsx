// Standalone authoring entry. Only the offline preview driver serves it. No sign in, preferences,
// workspace shell or operation handlers. The driver supplies app.css and intercepts every request.
import { createRoot } from "react-dom/client";
import { Framed, InlineView } from "./apps.tsx";
import { InlineRenderer, ViewRegistry } from "./render-context.ts";
import { registry } from "./views/registry.tsx";
import { HtmlFrame } from "./views/evidence.tsx";
import { isHtml } from "./views/file-facts.ts";
import PatchPanel from "./views/patch-panel.tsx";
import { providePanels } from "./views/app-panel.tsx";
import { provideLibraries } from "./views/drawing.tsx";

providePanels({ patch: PatchPanel });
provideLibraries({
  mermaid: () => import("./drawing/mermaid.ts"),
  plot: () => import("./drawing/plot.ts"),
  math: () => import("./drawing/math.ts"),
});

const { path, revision, text }: { path: string; revision: string; text: string } = await fetch("/input").then((r) =>
  r.json(),
);
const dir = "/preview";
const html = isHtml(path);
createRoot(document.getElementById("root")!).render(
  <InlineRenderer.Provider value={InlineView}>
    <ViewRegistry.Provider value={registry}>
      <div className={html ? "view-page app-page whole" : "view-page app-page"}>
        {html ? (
          <div className="authored">
            <HtmlFrame title={path} html={text} view={{ path, revision, dir, owner: null, direct: false }} />
          </div>
        ) : (
          <Framed
            path={path}
            file={{ ok: true, text, revision }}
            home={{ task: null, agent: null, dir }}
            recorded={null}
            finished={false}
            onRefused={(message) => {
              if (message) console.error(message);
            }}
          />
        )}
      </div>
    </ViewRegistry.Provider>
  </InlineRenderer.Provider>,
);
