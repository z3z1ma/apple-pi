import { useEffect, useRef, useState } from "react";
import type { DirectionEdition, DirectionRead } from "../core/tool-results.d.ts";
import { DirectionIndex } from "./direction-index.tsx";
import { DirectionEditor } from "./direction-editor.tsx";
import { DirectionReader } from "./direction-reader.tsx";
import { go, paths } from "./route.ts";
import "./direction.css";

type Props = { address?: string | undefined; draft?: { kind: "inquiry" | "proposal"; input: string } | undefined };
type Edit = {
  source?: { kind: "inquiry"; input: string; edition: DirectionEdition };
  reading?: DirectionRead;
  initialKind?: DirectionEdition["kind"] | undefined;
};
function Surface({ address, draft }: Props) {
  const [edit, set] = useState<Edit | undefined>(draft ? {} : undefined);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  return (
    <div className="direction">
      {!draft && (
        <div className="dir-surface" hidden={!!edit}>
          {address ? (
            <DirectionReader
              address={address}
              test={(edition) => set({ source: { kind: "inquiry", input: edition.ref, edition } })}
              write={(reading) => set({ reading })}
            />
          ) : (
            <DirectionIndex write={(initialKind) => set({ initialKind })} />
          )}
        </div>
      )}
      {edit && (
        <DirectionEditor
          {...edit}
          source={edit.source ?? draft}
          onClose={() => {
            if (draft) go(paths.direction(), true);
            else set(undefined);
          }}
          onPublished={(ref) => {
            if (active.current) {
              set(undefined);
              go(paths.direction(ref), !!draft);
            }
          }}
        />
      )}
    </div>
  );
}
export function Direction(props: Props) {
  return <Surface key={props.address ?? JSON.stringify(props.draft)} {...props} />;
}
