import { Button, Dialog, DialogActions, DialogContent, DialogContentText, DialogTitle, Stack } from "@mui/material";
import { api } from "../api";
import { messageOf, useNotify } from "../notify";
import { plural } from "../words";

/** Clear run logs: of one skill or all skills, or of blocs. Skills, blocs and schedules always stay. */
export default function ClearRunsDialog(props: {
  open: boolean;
  kind: "skills" | "blocs";
  skill?: string | null;
  title?: string;
  onClose: () => void;
  onCleared: () => void;
}) {
  const { open, kind, skill, title, onClose, onCleared } = props;
  const say = useNotify();
  const who = skill ? `“${title || skill}”` : "all skills";

  async function go(filter: { status?: "failed"; olderThanDays?: number }, what: string) {
    onClose();
    try {
      const r = kind === "blocs" ? await api.clearBlocRuns(filter) : await api.clearRuns(skill ?? null, filter);
      say(`Removed ${plural(r.removed, kind === "blocs" ? "bloc run" : "run")}${what}.`);
      onCleared();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  return (
    <Dialog open={open} onClose={onClose}>
      <DialogTitle>{kind === "blocs" ? "Clear bloc history" : `Clear history of ${who}`}</DialogTitle>
      <DialogContent>
        <DialogContentText sx={{ mb: 2 }}>
          {kind === "blocs"
            ? "Only run logs are removed. Your blocs and what they made stay."
            : "Only run logs are removed. Skills, schedules and recordings stay. “I saved you…” on Home counts only the runs that are left."}
        </DialogContentText>
        <Stack spacing={1}>
          {kind === "skills" && (
            <Button variant="outlined" onClick={() => go({ status: "failed" }, " that failed")}>
              Failed runs
            </Button>
          )}
          <Button
            variant="outlined"
            onClick={() =>
              kind === "blocs" ? go({ olderThanDays: 7 }, " older than 7 days") : go({ olderThanDays: 30 }, " older than 30 days")
            }
          >
            {kind === "blocs" ? "Runs older than 7 days" : "Runs older than 30 days"}
          </Button>
          <Button variant="outlined" color="error" onClick={() => go({}, "")}>
            {kind === "blocs" ? "Every bloc run" : `Every run of ${who}`}
          </Button>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>Cancel</Button>
      </DialogActions>
    </Dialog>
  );
}
