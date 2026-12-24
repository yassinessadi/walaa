import { Alert, Snackbar } from "@mui/material";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { t } from "./i18n";

type Say = (message: string, bad?: boolean) => void;
const Notify = createContext<Say>(() => {});

/** A short message at the bottom of the page ("Saved.", or what went wrong). */
export function NotifyProvider({ children }: { children: ReactNode }) {
  const [msg, setMsg] = useState<{ text: string; bad: boolean; key: number } | null>(null);
  const say = useCallback<Say>((text, bad = false) => setMsg({ text, bad, key: Date.now() }), []);
  return (
    <Notify.Provider value={say}>
      {children}
      <Snackbar
        key={msg?.key}
        open={!!msg}
        autoHideDuration={msg?.bad ? 8000 : 4000}
        onClose={(_, why) => why !== "clickaway" && setMsg(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
      >
        <Alert severity={msg?.bad ? "error" : "success"} variant="filled" onClose={() => setMsg(null)}>
          {msg ? t(msg.text) : null}
        </Alert>
      </Snackbar>
    </Notify.Provider>
  );
}

export const useNotify = () => useContext(Notify);

/** The message of anything thrown. */
export const messageOf = (err: unknown) => (err instanceof Error ? err.message : String(err));
