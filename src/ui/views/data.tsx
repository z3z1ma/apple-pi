import type { data as schemas } from "../../instruments/components/data.ts";
import { does } from "./host.tsx";
import type { Renderers } from "./registry.tsx";

export const data: Renderers<typeof schemas> = {
  Table: ({ props, children }) => (
    <div className="table-wrap view-table">
      <table>
        <thead>
          <tr>{props.columns.map((c, i) => <th key={i}>{c}</th>)}</tr>
        </thead>
        <tbody>
          {props.rows?.map((row, i) => (
            <tr key={i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>
          ))}
          {children}
        </tbody>
      </table>
    </div>
  ),
  Row: ({ props, on, element }) => {
    const press = on("press");
    const cells = props.cells.map((cell, i) => <td key={i}>{cell}</td>);
    if (!press.bound) return <tr>{cells}</tr>;
    return (
      <tr className="pressable" tabIndex={0} title={does(element, "press")} onClick={press.emit} onKeyDown={(e) => e.key === "Enter" && press.emit()}>
        {cells}
      </tr>
    );
  },
  Facts: ({ props }) => (
    <dl className="view-facts">
      {props.items.map((item, i) => (
        <div key={i}>
          <dt className="label">{item.label}</dt>
          <dd>{item.value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  ),
};
