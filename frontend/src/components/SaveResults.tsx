import ChecklistOutlined from "@mui/icons-material/ChecklistOutlined";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import NoteAltOutlined from "@mui/icons-material/NoteAltOutlined";
import SaveAltOutlined from "@mui/icons-material/SaveAltOutlined";
import TableChartOutlined from "@mui/icons-material/TableChartOutlined";
import {
  Alert,
  Autocomplete,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  TextField,
} from "@mui/material";
import { useState } from "react";
import { Link as RouterLink } from "react-router";
import { api } from "../api";
import { messageOf, useNotify } from "../notify";
import { friendlyError } from "../words";
import { t } from "../i18n";

/** A row to save: a title and its link, and any other values (snippet, price, date…). */
export type SavedRow = { title: string; url: string } & Record<string, unknown>;
type Where = "list" | "sheet" | "note";

const WHERE: Record<Where, { title: string; label: string; help: string }> = {
  list: {
    title: "Save to a list",
    label: "The list",
    help: "Each result becomes an item of the list (made if new). A result already in it isn't added twice.",
  },
  sheet: {
    title: "Save as a spreadsheet",
    label: "The sheet",
    help: "A table on this computer (data/sheets), one row per result: it opens in Excel, Arabic included.",
  },
  note: {
    title: "Save in a note",
    label: "The note",
    help: "The results are added at the end of the note, with today's date and their links.",
  },
};

/** "used iPhone 13" -> "used-iphone-13": the name Walaa gives a list, sheet or note (Latin letters,
 * like Walaa's own names; a search in Arabic is saved as "search-results" unless you name it). */
export function slugOf(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "search-results"
  );
}

function cell(v: unknown): string {
  const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** The rows as CSV, every value a column (the BOM lets Excel read Arabic). */
export function toCsv(rows: SavedRow[]): string {
  const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))].filter((c) => rows.some((r) => r[c] != null && r[c] !== ""));
  const order = ["title", "url", ...cols.filter((c) => c !== "title" && c !== "url")];
  return "\ufeff" + [order.join(","), ...rows.map((r) => order.map((c) => cell(r[c])).join(","))].join("\r\n");
}

/** The rows as a note: a numbered list of links. */
export function toNote(query: string, rows: SavedRow[]): string {
  const lines = rows.map((r, i) => {
    const line = typeof r.snippet === "string" && r.snippet ? ` — ${r.snippet.slice(0, 200)}` : "";
    return `${i + 1}. [${r.title.replace(/[[\]]/g, "")}](${r.url})${line}`;
  });
  return [`Search: ${query}`, "", ...lines].join("\n");
}

/** Save what a search found: to a list, a spreadsheet or a note (Walaa's own tools), or as a CSV file. */
export default function SaveResults({ query, rows }: { query: string; rows: SavedRow[] }) {
  const notify = useNotify();
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const [where, setWhere] = useState<Where | null>(null);
  const [name, setName] = useState("");
  const [sheets, setSheets] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function open(w: Where) {
    setAnchor(null);
    setWhere(w);
    setName(slugOf(query));
    setError("");
    if (w === "sheet")
      api
        .useTool("sheet", "list", {})
        .then((r) => setSheets(Array.isArray(r.result) ? (r.result as string[]) : []))
        .catch(() => setSheets([]));
  }

  function download() {
    setAnchor(null);
    const blob = new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `walaa-${slugOf(query)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function save() {
    if (!where) return;
    const n = slugOf(name);
    setBusy(true);
    setError("");
    try {
      if (where === "list") {
        const r = (await api.useTool("lists", "add", { list: n, items: rows })).result as { added?: number; skipped?: number };
        notify(
          `Added ${r?.added ?? 0} to the list ${n}${r?.skipped ? t(" ({skipped} were in it already)", { skipped: r.skipped }) : ""}`,
        );
      } else if (where === "sheet") {
        await api.useTool("sheet", "save", { sheet: n, rows });
        notify(t("Saved {length} rows in the sheet {n}", { length: rows.length, n: n }));
      } else {
        await api.useTool("notes", "write", { note: n, text: toNote(query, rows), mode: "add" });
        notify(t("Added {length} results to the note {n}", { length: rows.length, n: n }));
      }
      setWhere(null);
    } catch (err) {
      setError(friendlyError(messageOf(err)));
    } finally {
      setBusy(false);
    }
  }

  const replaces = where === "sheet" && sheets.includes(slugOf(name));
  return (
    <>
      <Button
        size="small"
        startIcon={<SaveAltOutlined />}
        onClick={(e) => setAnchor(e.currentTarget)}
        disabled={!rows.length}
        aria-haspopup="menu"
      >
        {t("Save")}
      </Button>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        <MenuItem onClick={() => open("list")}>
          <ListItemIcon>
            <ChecklistOutlined fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("To a list")} secondary={t("Lists & notes")} />
        </MenuItem>
        <MenuItem onClick={() => open("sheet")}>
          <ListItemIcon>
            <TableChartOutlined fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("As a spreadsheet")} secondary={t("opens in Excel")} />
        </MenuItem>
        <MenuItem onClick={() => open("note")}>
          <ListItemIcon>
            <NoteAltOutlined fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("In a note")} secondary={t("with their links")} />
        </MenuItem>
        <MenuItem onClick={download}>
          <ListItemIcon>
            <DownloadOutlined fontSize="small" />
          </ListItemIcon>
          <ListItemText primary={t("Download CSV")} secondary={`${rows.length} rows`} />
        </MenuItem>
      </Menu>

      <Dialog open={!!where} onClose={() => !busy && setWhere(null)} fullWidth maxWidth="xs">
        {where && (
          <>
            <DialogTitle>{WHERE[where].title}</DialogTitle>
            <DialogContent>
              <DialogContentText sx={{ mb: 2 }}>{WHERE[where].help}</DialogContentText>
              <Autocomplete
                freeSolo
                options={where === "sheet" ? sheets : []}
                inputValue={name}
                onInputChange={(_, v) => setName(v)}
                renderInput={(p) => (
                  <TextField
                    {...p}
                    autoFocus
                    label={WHERE[where].label}
                    helperText={t("Saved as {slugOf}", { slugOf: slugOf(name) })}
                  />
                )}
              />
              {replaces && (
                <Alert severity="warning" sx={{ mt: 2 }}>
                  {t("The sheet {slugOf} already exists: saving replaces what it has. Choose another name to keep it.", {
                    slugOf: slugOf(name),
                  })}
                </Alert>
              )}
              {error && (
                <Alert severity="error" sx={{ mt: 2 }}>
                  {error}
                </Alert>
              )}
            </DialogContent>
            <DialogActions>
              {where !== "sheet" && (
                <Button
                  component={RouterLink}
                  to={where === "list" ? `/lists/${slugOf(name)}` : `/notes/${slugOf(name)}`}
                  sx={{ mr: "auto" }}
                >
                  {t("Open it")}
                </Button>
              )}
              <Button onClick={() => setWhere(null)} disabled={busy}>
                {t("Cancel")}
              </Button>
              <Button
                variant="contained"
                color={replaces ? "warning" : "primary"}
                onClick={() => void save()}
                disabled={busy || !name.trim()}
              >
                {replaces ? t("Replace it") : t("Save")}
              </Button>
            </DialogActions>
          </>
        )}
      </Dialog>
    </>
  );
}
