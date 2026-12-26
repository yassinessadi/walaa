import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import { IconButton, Tooltip } from "@mui/material";
import { t } from "../i18n";

/** A copy button: puts the text on the clipboard, then says so with `onDone` (a toast). */
export default function CopyButton(props: {
  text: string;
  /** What the button says when you point at it (default: Copy). */
  title?: string;
  /** The name read by screen readers, when it's more than the title. */
  label?: string;
  /** What to say once copied (default: Copied.). */
  done?: string;
  onDone?: (message: string) => void;
  small?: boolean;
}) {
  const { text, title = t("Copy"), done = t("Copied."), small } = props;
  return (
    <Tooltip title={title}>
      <IconButton
        size={small ? "small" : "medium"}
        aria-label={props.label ?? title}
        onClick={() => navigator.clipboard?.writeText(text).then(() => props.onDone?.(done))}
      >
        <ContentCopyOutlined sx={small ? { fontSize: 16 } : undefined} />
      </IconButton>
    </Tooltip>
  );
}
