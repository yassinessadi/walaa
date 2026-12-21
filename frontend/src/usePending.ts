import { useCallback, useEffect, useState } from "react";
import { api, type Approval } from "./api";

/** The questions waiting for you, checked every few seconds while the page is open. */
export function usePending(everyMs = 4000) {
  const [items, setItems] = useState<Approval[]>([]);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    try {
      setItems(await api.approvals("pending"));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, everyMs);
    return () => window.clearInterval(timer);
  }, [refresh, everyMs]);

  return { items, error, refresh };
}
