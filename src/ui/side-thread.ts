import { operation } from "./api.ts";

/** A side thread is an ordinary fork, with an internally assigned name. */
export async function startSideThread({
  from,
  entry,
  question,
  refs,
}: {
  from: string;
  entry?: string | undefined;
  question: string;
  refs: string[];
}) {
  const result = await operation("fork", { from, entry, message: question, refs, sideThread: true });
  if (!result || typeof result.id !== "string" || typeof result.name !== "string")
    throw new Error("The fork did not return an agent.");
  return { id: result.id, name: result.name };
}
