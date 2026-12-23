import { useLayoutEffect, useRef, useState } from "react";

export const STACK_CODEBASE_BELOW = 496;

// Shares the Codebase-only workbench breakpoint in shell.css (not the shell-wide mobile breakpoint).
export const swapsCodebaseReading = () => matchMedia("(max-width: 1100px)").matches;
export const isReadingBeside = () =>
  swapsCodebaseReading() && !!document.querySelector('.body[data-place="codebase"].with-panel:not([data-code-only])');

export function useCodebaseLayout() {
  const page = useRef<HTMLElement>(null);
  const editor = useRef<HTMLElement>(null);
  const [width, setWidth] = useState(960);
  useLayoutEffect(() => {
    const root = page.current!;
    const measure = () => setWidth(root.clientWidth);
    const observer = new ResizeObserver(measure);
    observer.observe(root);
    measure();
    return () => observer.disconnect();
  }, []);
  return { page, editor, width, narrow: width < STACK_CODEBASE_BELOW };
}

export function useExplorerPresentation(narrow: boolean, hasFile: boolean, live: boolean) {
  const [wideFolded, setWideFolded] = useState(false);
  const [narrowFolded, setNarrowFolded] = useState<boolean>();
  const [revealRequest, setRevealRequest] = useState<{ path: string; request: number }>();
  // On a phone the explorer replaces the editor. Entering a session must
  // reveal it even if the user explicitly opened Files before joining.
  useLayoutEffect(() => setNarrowFolded(undefined), [live]);
  const filesFolded = narrow ? (narrowFolded ?? (live || hasFile)) : wideFolded;
  const setFilesFolded = narrow ? setNarrowFolded : setWideFolded;
  const reveal = (path: string) => {
    setFilesFolded(false);
    setRevealRequest((last) => ({ path, request: (last?.request ?? 0) + 1 }));
  };
  return { filesFolded, setFilesFolded, setNarrowFolded, reveal, revealRequest };
}
