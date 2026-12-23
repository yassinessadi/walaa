import { createContext, useContext } from "react";
import type { Icon } from "../api";

/** What a node or an arrow on the canvas can ask the editor to do. */
export interface EditorActions {
  /** Open the "+" menu: the step picked there hangs from this dot (and goes before `before`, if given). */
  quickAdd: (source: string, handle: string, anchor: HTMLElement, before?: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  removeEdge: (id: string) => void;
  /** A tool's logo, so its steps show it (none: the step's own icon). */
  iconOf?: (tool: string) => Icon | null | undefined;
  /** A tool's everyday name ("Desktop apps"), for the title of its steps. */
  titleOf?: (tool: string) => string | undefined;
}

export const ActionsContext = createContext<EditorActions | null>(null);

export function useActions(): EditorActions | null {
  return useContext(ActionsContext);
}
