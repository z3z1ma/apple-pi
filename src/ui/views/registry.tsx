// Every component's renderer, collected once. See the convention at the top of src/apps/catalog.ts.
import { useEffect, type ReactNode } from "react";
import type { z } from "zod";
import type { UIElement } from "@json-render/core";
import type { ComponentRegistry, ComponentRenderProps, EventHandle } from "@json-render/react";
import { components, definition, families, type ComponentDef } from "../../apps/catalog.ts";
import { charts } from "./chart.tsx";
import { dialogs } from "./dialogs.tsx";
import { git } from "./git.tsx";
import { terminals } from "./terminals.tsx";
import { data } from "./data.tsx";
import { display } from "./display.tsx";
import { drawing } from "./drawing.tsx";
import { evidence } from "./evidence.tsx";
import { Contained, useView } from "./host.tsx";
import { inputs } from "./inputs.tsx";
import { layout } from "./layout.tsx";
import { live } from "./live.tsx";
import { review } from "./review.tsx";
import "./views.css";

export type ViewProps<P> = {
  props: P;
  children?: ReactNode;
  emit: (event: string) => void;
  on: (event: string) => EventHandle;
  bindings?: Record<string, string> | undefined;
  element: UIElement;
};
export type Renderers<F extends Record<string, ComponentDef>> = {
  [K in keyof F]: (view: ViewProps<z.infer<F[K]["props"]>>) => ReactNode;
};

const rendererFamilies = {
  dialogs,
  git,
  terminals,
  layout,
  data,
  display,
  charts,
  drawing,
  evidence,
  review,
  inputs,
  live,
} satisfies {
  [F in keyof typeof families]: Renderers<(typeof families)[F]>;
};

// Family declarations give prop-type and missing-key checks at compile time. Also check exact membership
// at startup, because spread entries can hide extra or duplicate names from TypeScript.
for (const family of Object.keys(families) as (keyof typeof families)[]) {
  const expected = Object.keys(families[family]);
  const actual = Object.keys(rendererFamilies[family]);
  if (actual.length !== expected.length || actual.some((name) => !expected.includes(name)))
    throw new Error(`App renderers do not match ${family} schemas`);
}
const renderers = Object.fromEntries(
  Object.values(rendererFamilies).flatMap((family) => Object.entries(family)),
) as Renderers<typeof components>;

function ViewError({ type, text }: { type: string; text: string }) {
  const { report } = useView();
  useEffect(() => report(`${type}: ${text}`), [type, text]);
  return (
    <p className="view-error" role="alert">
      {type}: {text}
    </p>
  );
}

// Props reach a renderer only after they match its schema as resolved now, so data of the wrong shape prints an
// error in the component's place; a renderer that throws does the same.
export const registry: ComponentRegistry = Object.fromEntries(
  Object.entries(renderers).map(([type, Render]) => [
    type,
    ({ element, children, emit, on, bindings }: ComponentRenderProps) => {
      const props = definition(type).props.safeParse(element.props);
      if (!props.success)
        return (
          <ViewError type={type} text={props.error.issues.map((i) => `${i.path.join("/")}: ${i.message}`).join("; ")} />
        );
      return (
        <Contained input={props.data} fallback={(error) => <ViewError type={type} text={error.message} />}>
          <Render props={props.data as never} element={element} emit={emit} on={on} bindings={bindings}>
            {children}
          </Render>
        </Contained>
      );
    },
  ]),
);
