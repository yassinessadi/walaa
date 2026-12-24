import AddOutlined from "@mui/icons-material/AddOutlined";
import {
  Box,
  Button,
  Checkbox,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import type { Cell, Review, ReviewRow } from "../../api";
import { t } from "../../i18n";

/** A column holding a picture's address: shown as a thumbnail above its text. */
const PICTURE = /^(image|picture|thumbnail|photo)$/i;

/** A web picture as it is; a picture of your folders (pictures/cat.png) through the server. */
export function pictureSrc(value: string): string {
  if (/^https:\/\//.test(value)) return value;
  if (/^[\w.-]+\/.+\.(png|jpe?g|gif|webp|bmp|avif|tiff?)$/i.test(value) && !value.includes(".."))
    return `/files/picture?path=${encodeURIComponent(value)}`;
  return "";
}

/** What the page holds while you edit: rows keep a "keep" tick next to their values. */
export type Draft =
  | { kind: "table"; columns: string[]; rows: { keep: boolean; row: ReviewRow }[] }
  | { kind: "list"; items: { keep: boolean; text: string }[] }
  | { kind: "fields"; values: Record<string, string> }
  | { kind: "text"; text: string };

const show = (v: Cell | undefined) => (v === null || v === undefined ? "" : String(v));

export function draftOf(review: Review): Draft {
  switch (review.kind) {
    case "table":
      return {
        kind: "table",
        columns: review.columns,
        rows: review.data.map((row) => ({ keep: true, row: { ...row } })),
      };
    case "list":
      return { kind: "list", items: review.data.map((v) => ({ keep: true, text: show(v) })) };
    case "fields":
      return {
        kind: "fields",
        values: Object.fromEntries(Object.entries(review.data).map(([k, v]) => [k, show(v)])),
      };
    default:
      return { kind: "text", text: review.data };
  }
}

/** What goes back to the server: only the rows and items you kept, cells as text. */
export function editedOf(draft: Draft): unknown {
  switch (draft.kind) {
    case "table":
      return draft.rows
        .filter((r) => r.keep)
        .map(({ row }) => {
          const out: Record<string, Cell> = {};
          for (const [k, v] of Object.entries(row)) out[k] = k === "_row" ? v : show(v);
          return out;
        });
    case "list":
      return draft.items.filter((i) => i.keep).map((i) => i.text);
    case "fields":
      return draft.values;
    default:
      return draft.text;
  }
}

export function keptOf(draft: Draft): string {
  if (draft.kind === "table")
    return t("{length} of {length2} rows kept", { length: draft.rows.filter((r) => r.keep).length, length2: draft.rows.length });
  if (draft.kind === "list") return `${draft.items.filter((i) => i.keep).length} of ${draft.items.length} kept`;
  return "";
}

const cellInput = { fontSize: 14, py: 0.5 };

export default function ReviewEditor({
  review,
  draft,
  onChange,
  disabled,
}: {
  review: Review;
  draft: Draft;
  onChange: (d: Draft) => void;
  disabled?: boolean;
}) {
  const more = "more" in review && review.more ? review.more : 0;

  let body;
  if (draft.kind === "table") {
    const setRow = (i: number, change: Partial<{ keep: boolean; row: ReviewRow }>) =>
      onChange({ ...draft, rows: draft.rows.map((r, j) => (j === i ? { ...r, ...change } : r)) });
    const allKept = draft.rows.every((r) => r.keep);
    body = (
      <>
        <TableContainer sx={{ maxHeight: 420, border: 1, borderColor: "divider", borderRadius: 1 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox">
                  <Tooltip title={allKept ? t("Untick all") : t("Tick all")}>
                    <Checkbox
                      size="small"
                      checked={allKept}
                      indeterminate={!allKept && draft.rows.some((r) => r.keep)}
                      disabled={disabled}
                      onChange={(e) => onChange({ ...draft, rows: draft.rows.map((r) => ({ ...r, keep: e.target.checked })) })}
                    />
                  </Tooltip>
                </TableCell>
                {draft.columns.map((c) => (
                  <TableCell key={c} sx={{ fontWeight: 600, whiteSpace: "nowrap" }}>
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {draft.rows.map((r, i) => (
                <TableRow key={i} sx={{ opacity: r.keep ? 1 : 0.45 }}>
                  <TableCell padding="checkbox">
                    <Checkbox
                      size="small"
                      checked={r.keep}
                      disabled={disabled}
                      slotProps={{ input: { "aria-label": t("Keep row {n}", { n: i + 1 }) } }}
                      onChange={(e) => setRow(i, { keep: e.target.checked })}
                    />
                  </TableCell>
                  {draft.columns.map((c) => (
                    <TableCell key={c} sx={{ minWidth: 120, py: 0.25 }}>
                      {PICTURE.test(c) && pictureSrc(show(r.row[c])) && (
                        <Box
                          component="img"
                          src={pictureSrc(show(r.row[c]))}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          sx={{ display: "block", width: 120, maxHeight: 90, objectFit: "cover", borderRadius: 1, my: 0.5 }}
                        />
                      )}
                      <TextField
                        variant="standard"
                        fullWidth
                        multiline
                        maxRows={4}
                        value={show(r.row[c])}
                        disabled={disabled || !r.keep}
                        onChange={(e) => setRow(i, { row: { ...r.row, [c]: e.target.value } })}
                        slotProps={{ input: { disableUnderline: true, sx: cellInput } }}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
        <Button
          size="small"
          startIcon={<AddOutlined />}
          disabled={disabled}
          sx={{ mt: 1 }}
          onClick={() =>
            onChange({
              ...draft,
              rows: [...draft.rows, { keep: true, row: Object.fromEntries(draft.columns.map((c) => [c, ""])) }],
            })
          }
        >
          {t("Add a row")}
        </Button>
      </>
    );
  } else if (draft.kind === "list") {
    const setItem = (i: number, change: Partial<{ keep: boolean; text: string }>) =>
      onChange({ ...draft, items: draft.items.map((it, j) => (j === i ? { ...it, ...change } : it)) });
    body = (
      <Stack spacing={0.5}>
        {draft.items.map((it, i) => (
          <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "center", opacity: it.keep ? 1 : 0.45 }}>
            <Checkbox
              size="small"
              checked={it.keep}
              disabled={disabled}
              slotProps={{ input: { "aria-label": t("Keep item {n}", { n: i + 1 }) } }}
              onChange={(e) => setItem(i, { keep: e.target.checked })}
            />
            <TextField
              size="small"
              fullWidth
              value={it.text}
              disabled={disabled || !it.keep}
              onChange={(e) => setItem(i, { text: e.target.value })}
            />
          </Stack>
        ))}
        <Box>
          <Button
            size="small"
            startIcon={<AddOutlined />}
            disabled={disabled}
            onClick={() => onChange({ ...draft, items: [...draft.items, { keep: true, text: "" }] })}
          >
            {t("Add one")}
          </Button>
        </Box>
      </Stack>
    );
  } else if (draft.kind === "fields") {
    body = (
      <Stack spacing={1.5}>
        {Object.entries(draft.values).map(([k, v]) => (
          <TextField
            key={k}
            size="small"
            label={k}
            value={v}
            multiline={v.length > 60}
            disabled={disabled}
            onChange={(e) => onChange({ ...draft, values: { ...draft.values, [k]: e.target.value } })}
          />
        ))}
      </Stack>
    );
  } else {
    body = (
      <TextField
        fullWidth
        multiline
        minRows={4}
        maxRows={18}
        value={draft.text}
        disabled={disabled}
        onChange={(e) => onChange({ ...draft, text: e.target.value })}
      />
    );
  }

  return (
    <Box sx={{ my: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ mb: 1, alignItems: "baseline", flexWrap: "wrap" }}>
        <Typography variant="subtitle2">{review.title}</Typography>
        <Typography variant="caption" color="text.secondary">
          {keptOf(draft)}
        </Typography>
      </Stack>
      {body}
      {more > 0 && (
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", mt: 0.5 }}>
          {t("{more} more weren't shown and won't be passed on.", { more: more })}
        </Typography>
      )}
    </Box>
  );
}
