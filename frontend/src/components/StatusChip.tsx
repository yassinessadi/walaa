import { Chip } from "@mui/material";
import { t } from "../i18n";
import { RUN_STATUS } from "../words";

type Color = "default" | "info" | "success" | "warning" | "error";
export type StatusWords = Record<string, [string, Color]>;

/** A run's status as a small colored chip: done, failed, stopped… (RUN_STATUS, or the words you give). */
export default function StatusChip({ status, words = RUN_STATUS }: { status: string; words?: StatusWords }) {
  const [label, color] = words[status] ?? [status || "?", "default"];
  return (
    <Chip
      size="small"
      color={color}
      variant={status === "waiting" && words !== RUN_STATUS ? "outlined" : "filled"}
      label={t(label)}
      sx={{ minWidth: 72 }}
    />
  );
}
