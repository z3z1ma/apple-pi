import { lazy, Suspense } from "react";
import type { TaskInfo } from "./api.ts";
import { go, paths } from "./route.ts";

// Keep Pierre's editor and highlighter off the application startup path.
const Directory = lazy(() => import("./task-directory.tsx"));

export function Files({ task, at }: { task: TaskInfo; at: string }) {
  const into = (path: string) => go(`${paths.task(task.id)}?files=${encodeURIComponent(path)}`);
  const root = task.dir.replace(/\/$/, "");
  const valid =
    at === task.dir ||
    (at.startsWith(`${root}/`) &&
      at
        .slice(root.length + 1)
        .split("/")
        .every((part) => part && part !== ".." && part !== "."));
  if (!valid)
    return (
      <p className="task-files" role="alert">
        Not a folder in this task.{" "}
        <button className="link" onClick={() => into(task.dir)}>
          Open task artifacts
        </button>
      </p>
    );
  return (
    <Suspense
      fallback={
        <p className="empty" role="status">
          Opening artifacts…
        </p>
      }
    >
      <Directory key={`${task.id}:${at}`} task={task} at={at} into={into} />
    </Suspense>
  );
}
