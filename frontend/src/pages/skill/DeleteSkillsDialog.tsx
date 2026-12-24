import { Alert, Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle } from "@mui/material";
import { useState } from "react";
import { api } from "../../api";
import { messageOf } from "../../notify";
import { plural } from "../../words";
import { t } from "../../i18n";

/** Delete skills: they go to the trash for 7 days, so this can be undone in Settings. */
export default function DeleteSkillsDialog(props: {
  open: boolean;
  names: string[];
  onClose: () => void;
  onDone: (done: number) => void;
}) {
  const { open, names, onClose, onDone } = props;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function go() {
    setBusy(true);
    setError("");
    let done = 0;
    const failed: string[] = [];
    for (const n of names) {
      try {
        await api.deleteSkill(n);
        done += 1;
      } catch (err) {
        failed.push(`${n}: ${messageOf(err)}`);
      }
    }
    setBusy(false);
    if (failed.length) setError(failed.join("\n"));
    else onDone(done);
  }

  return (
    <Dialog open={open} onClose={busy ? undefined : onClose}>
      <DialogTitle>{t("Delete {plural}?", { plural: plural(names.length, "skill") })}</DialogTitle>
      <DialogContent>
        <DialogContentText>
          {t("They go to the trash (Settings) for 7 days. Their schedules are removed; run history stays until you clear it.")}
        </DialogContentText>
        {error && (
          <Alert severity="error" sx={{ mt: 2, whiteSpace: "pre-line" }}>
            {error}
          </Alert>
        )}
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("Cancel")}
        </Button>
        <Button color="error" variant="contained" onClick={go} disabled={busy || !names.length}>
          {t("Delete")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
