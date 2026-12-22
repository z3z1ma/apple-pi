import type { AgentSessionEvent } from "@earendil-works/pi-coding-agent";
import type { BashDetails, TrajectoryInfo } from "./api.ts";
import { streamingText } from "./record-facts.ts";
import { Words } from "./words.tsx";

// While text streams, its last word may be half written; it appears once it is whole.
const wholeWords = (text: string) => text.replace(/\S+$/, "").trimEnd();

// The newest text in a fixed frame: output while a command runs, else the reply as it streams, else the last reply.
export function Tail({
  t,
  partial,
  running,
}: {
  t: TrajectoryInfo;
  partial?: AgentSessionEvent | null | undefined;
  running: boolean;
}) {
  const bash =
    partial?.type === "tool_execution_update" ? (partial.partialResult?.details as BashDetails | undefined) : undefined;
  const streamed = streamingText(partial);
  if (running && bash)
    return (
      <div className="tail out">
        <div className="clip">
          <pre>
            {bash.stdout.replace(/\n$/, "")}
            {bash.stderr && <span className="err">{bash.stderr.replace(/\n$/, "")}</span>}
          </pre>
        </div>
      </div>
    );
  if (streamed)
    return (
      <div className="tail words">
        <div className="clip">
          <Words text={wholeWords(streamed)}>
            <span className="caret" />
          </Words>
        </div>
      </div>
    );
  return t.last_text ? (
    <div className="tail words said">
      <div className="clip">
        <Words text={t.last_text.trim()} />
      </div>
    </div>
  ) : null;
}
