import { endpointList } from "./core/api.ts";
import { readFileSync } from "node:fs";
import { componentNames, proposable } from "./apps/catalog.ts";
import { resourceFile } from "./layout.ts";
import { shape, type Described } from "./operations.ts";
import { directionFields, ideaFields, parameters, recordFields, taskFields } from "./parameters.ts";

type Properties = Described["parameters"]["properties"];

// The model sees a flat object. Use the same field sets as validation to
// recover discriminated unions and reject keys belonging to other variants.
function variant(
  properties: Properties,
  { required, optional }: { required: string[]; optional: string[] },
  action?: string,
) {
  const keys = [...required, ...optional];
  const fields = Object.fromEntries(keys.map((key) => [key, properties[key]]));
  if (action) {
    fields.action = { const: action };
    required = ["action", ...required];
  }
  return shape({ type: "object", properties: fields, required }, true);
}

function input({ name, parameters }: Described) {
  const properties = parameters.properties;
  if (name === "agent_control")
    return [
      variant(properties, { required: ["names"], optional: [] }, "stop"),
      variant(properties, { required: ["names"], optional: ["expected_ids"] }, "retire"),
    ].join(" | ");
  if (name === "deadline")
    return ["task", "name"]
      .map((target) => variant(properties, { required: [target, "deadline"], optional: [] }))
      .join(" | ");
  if (name === "state")
    return [
      variant(properties, { required: ["ref"], optional: [] }),
      variant(properties, {
        required: ["scope"],
        optional: Object.keys(properties).filter((k) => k !== "scope" && k !== "ref"),
      }),
    ].join(" | ");
  if (name === "network") return "Record<string, never>";
  if (name === "canvas")
    return [
      "Record<string, never>",
      variant(properties, { required: ["id"], optional: ["revision"] }),
      variant(properties, { required: ["create"], optional: [] }),
      variant(properties, { required: ["publish"], optional: [] }),
    ].join(" | ");
  if (name === "code_room")
    return [
      "Record<string, never>",
      variant(properties, { required: ["grant"], optional: ["path", "query", "offset"] }),
      variant(properties, { required: ["grant", "path", "edit"], optional: ["query", "offset"] }),
    ].join(" | ");
  return actionInput(name, parameters);
}
function actionInput(name: string, parameters: Described["parameters"]) {
  const properties = parameters.properties;
  if (name === "direction")
    return Object.entries(directionFields)
      .map(([action, fields]) => variant(properties, fields, action))
      .join(" | ");
  if (name === "idea")
    return Object.entries(ideaFields)
      .map(([action, fields]) => {
        const edit = action === "archive" || action === "restore";
        return variant(edit ? { ...properties, expected: { type: "integer" } } : properties, fields, action);
      })
      .join(" | ");
  if (name === "task")
    return Object.entries(taskFields)
      .map(([action, fields]) => variant(properties, { ...fields, required: ["id", ...fields.required] }, action))
      .join(" | ");
  if (name === "record")
    return Object.values(recordFields)
      .map((fields) => variant(properties, fields))
      .join(" | ");
  if (name === "select")
    return shape({ ...parameters, properties: { ...properties, events: { type: "SelectEvent[]" } } }, true);
  return shape(parameters, true);
}

// Provider schemas describe the first level of select. The runtime validates
// the same event keys at every depth, one per event.
function selectEvents({ parameters }: Described) {
  const event = (parameters.properties.events as { items: { anyOf: [{ properties: Properties }] } }).items.anyOf[0];
  const properties = { ...event.properties, any: { type: "SelectEvent[]" }, all: { type: "SelectEvent[]" } };
  return `interface Events ${shape({ ...event, properties, required: Object.keys(properties) }, true)}
export type SelectEvent = { [K in keyof Events]: Pick<Events,K> & Partial<Record<Exclude<keyof Events,K>,never>> }[keyof Events];`;
}

function inputs(definitions: Described[]) {
  return definitions.map((definition) => `  ${definition.name}: ${input(definition)};`).join("\n");
}

function methods(definitions: Described[], kind: "Tool" | "Control", indent = "    ") {
  return definitions
    .map(({ name, description }) => {
      const key = JSON.stringify(name);
      const args = `${kind}Inputs[${key}]`;
      const empty =
        name === "canvas" || name === "peers" || name === "network" || name === "code_room"
          ? `${indent}${name}(args?: undefined, options?: CallOptions): Promise<${kind}Result<${key}, {}>>;\n`
          : "";
      return `${indent}/** ${description.replaceAll("*/", "* /")} */
${empty}${indent}${name}<const I extends ${args}>(args: I & Exact<I, ${args}>, options?: CallOptions): Promise<${kind}Result<${key}, I>>;`;
    })
    .join("\n");
}

function endpointTypes() {
  const inputs = endpointList.map(
    ({ name, parameters }) =>
      `  ${name}: ${Object.keys(parameters.properties).length ? shape(parameters, true) : "Record<string, never>"};`,
  );
  const methods = endpointList.map(({ name, description, method, path, parameters }) => {
    const key = JSON.stringify(name);
    const args = `ApiInputs[${key}]`;
    const empty = parameters.required?.length
      ? ""
      : `    ${name}(params?: undefined, options?: CallOptions): Promise<PageResults[${key}]>;\n`;
    return `    /** ${method} ${path} — ${description.replaceAll("*/", "* /")} */
${empty}    ${name}<const I extends ${args}>(params: I & Exact<I, ${args}>, options?: CallOptions): Promise<PageResults[ApiResultKey<${key}, I>]>;`;
  });
  return `${readFileSync(resourceFile("core/api-results.d.ts"), "utf8")}
export interface ApiInputs {
${inputs.join("\n")}
}
type PageResults = ApiResults<PageState, Skill, AppMetadata>;
export interface EndpointDescriptor {
  name: keyof ApiInputs;
  method: "GET";
  path: string;
  parameters: { type:"object"; properties: Record<string, Record<string,unknown>>; required?: string[] };
  description: string;
  result: "json" | "stream" | "bytes";
}
export interface WorkspaceApi {
    list(options?: CallOptions): Promise<EndpointDescriptor[]>;
${methods.join("\n")}
}`;
}

export function programTypes(tools: Described[], agentControls: Described[]) {
  const results = readFileSync(resourceFile("core/tool-results.d.ts"), "utf8");
  const common = `${results}
${selectEvents(tools.find((tool) => tool.name === "select")!)}
export interface ToolInputs {
${inputs(tools)}
}
export interface ControlInputs {
${inputs(agentControls)}
}

type Exact<I, Allowed> = Allowed extends unknown ? I extends Allowed ? Record<Exclude<keyof I, keyof Allowed>, never> : never : never;
interface Descriptor { name: string; description: string; parameters: Record<string, unknown>; callerScope: string }
`;
  const controls = `  controls: {
    list(options?: CallOptions): Promise<Descriptor[]>;
${methods(agentControls, "Control")}
  };`;
  const script = `${common}export interface ApplePi {
${methods(tools, "Tool", "  ")}
  mcp: McpClient;
  skills(options?: CallOptions): Promise<Skill[]>;
  tools(options?: CallOptions): Promise<Descriptor[]>;
${controls}
}
declare global { const pi: ApplePi }
`;
  // A proposal uses the narrower schemas accepted by the human's composer.
  const proposals = proposable.map((name) => `  ${name}: ${actionInput(name, parameters[name])};`).join("\n");
  const page = `${common}${readFileSync(resourceFile("core/page-api.d.ts"), "utf8")}
${endpointTypes()}
interface ProposalInputs {
${proposals}
}
export type ComponentName = ${shape({ enum: componentNames }, true)};
export interface ApplePi extends PageKit<ProposalInputs, ComponentName> {
  api: WorkspaceApi;
  tools: {
    list(options?: CallOptions): Promise<Descriptor[]>;
${methods(tools, "Tool")}
  };
${controls}
}
/** The host invokes a script once per event. No DOM, open streams or browser globals. */
export type WorkerKit = Pick<ApplePi,"worker"|"file"|"files"|"run"|"terminal"|"sql"|"tools"|"controls"> & {
  api:Omit<WorkspaceApi,"events"|"watch"|"terminalStream">;
  app: Omit<ApplePi["app"],"sidebar"|"remember"|"resume"|"openSettings"|"options"|"onSettings"|"state"> & {state:Omit<ApplePi["app"]["state"],"watch">};
  fetch(path:string,options?:{method?:"GET"|"POST";body?:string;headers?:Record<string,string>}):Promise<Pick<Response,"ok"|"status"|"statusText"|"headers"|"json"|"text"|"arrayBuffer">>;
};
declare global {
  const applePi: ApplePi;
  interface Window { applePi: ApplePi }
}
`;
  return { script, page };
}
