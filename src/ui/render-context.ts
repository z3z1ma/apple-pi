import { createContext, type ComponentType } from "react";
import type { ComponentRegistry } from "@json-render/react";

// The renderer and its inline view can recursively render each other. Inject both at the UI roots.
export const ViewRegistry = createContext<ComponentRegistry>({});
export type Said = { ref: string; agent: string; before?: number };
export const InlineRenderer = createContext<ComponentType<{ text: string; said: Said | null; n: number }>>(() => null);
