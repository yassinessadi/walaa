import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "@mui/material";
import { useCallback, useState, type ReactNode } from "react";
import { t } from "../i18n";

/** "Are you sure?" before something that can't be undone easily. */
export default function Confirm(props: {
  open: boolean;
  title: string;
  text: ReactNode;
  label: string;
  danger?: boolean;
  onYes: () => void | Promise<void>;
  onClose: () => void;
}) {
  const { open, title, text, label, danger = true, onYes, onClose } = props;
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open={open} onClose={busy ? undefined : onClose}>
      <DialogTitle>{t(title)}</DialogTitle>
      <DialogContent>
        <DialogContentText>{typeof text === "string" ? t(text) : text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("Cancel")}
        </Button>
        <Button
          color={danger ? "error" : "primary"}
          variant="contained"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              await onYes();
            } finally {
              setBusy(false);
              onClose();
            }
          }}
        >
          {t(label)}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

/** A Confirm and the state that opens it: `const [ask, dialog] = useConfirm(); ask({...})`. */
export function useConfirm() {
  const [req, setReq] = useState<null | {
    title: string;
    text: ReactNode;
    label: string;
    danger?: boolean;
    onYes: () => void | Promise<void>;
  }>(null);
  const dialog = req ? <Confirm open {...req} onClose={() => setReq(null)} /> : null;
  return [setReq, dialog] as const;
}

/** The same question, answered as a promise: `const [ask, dialog] = useAsk(); if (await ask({...})) …`.
 *  For a step in the middle of other work (leave without saving? replace it?). */
export function useAsk() {
  const [req, setReq] = useState<null | {
    title: string;
    text: ReactNode;
    label: string;
    danger?: boolean;
    resolve: (ok: boolean) => void;
  }>(null);
  const ask = useCallback(
    (q: { title: string; text: ReactNode; label: string; danger?: boolean }) =>
      new Promise<boolean>((resolve) => setReq({ ...q, resolve })),
    [],
  );
  const done = (ok: boolean) => {
    req?.resolve(ok);
    setReq(null);
  };
  const dialog = req ? (
    <Dialog open onClose={() => done(false)}>
      <DialogTitle>{t(req.title)}</DialogTitle>
      <DialogContent>
        <DialogContentText>{typeof req.text === "string" ? t(req.text) : req.text}</DialogContentText>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => done(false)}>{t("Cancel")}</Button>
        <Button variant="contained" color={req.danger ? "error" : "primary"} onClick={() => done(true)} autoFocus>
          {t(req.label)}
        </Button>
      </DialogActions>
    </Dialog>
  ) : null;
  return [ask, dialog] as const;
}
