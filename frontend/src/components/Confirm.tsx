import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "@mui/material";
import { useState, type ReactNode } from "react";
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
