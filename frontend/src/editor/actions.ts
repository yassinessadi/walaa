import { createContext, useContext } from "react";

/** What a node or an arrow on the canvas can ask the editor to do. */
export interface EditorActions {
  /** Open the "+" menu: the step picked there hangs from this dot (and goes before `before`, if given). */
  quickAdd: (source: string, handle: string, anchor: HTMLElement, before?: string) => void;
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  removeEdge: (id: string) => void;
}

export const ActionsContext = createContext<EditorActions | null>(null);

export function useActions(): EditorActions | null {
  return useContext(ActionsContext);
}
