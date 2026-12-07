import type { layout as schemas } from "../../instruments/components/layout.ts";
import { Words } from "../words.tsx";
import type { Renderers } from "./registry.tsx";

export const layout: Renderers<typeof schemas> = {
  Stack: ({ children }) => <div className="stack">{children}</div>,
  Columns: ({ props, children }) => (
    <section aria-label={props.title} className="columns">
      {props.title && <h3>{props.title}</h3>}
      <div className="columns-row">{children}</div>
    </section>
  ),
  Text: ({ props }) => <p>{props.text}</p>,
  Markdown: ({ props }) => <Words text={props.text} className="view-md" />,
};
