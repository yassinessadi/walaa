import TableRowsOutlined from "@mui/icons-material/TableRowsOutlined";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  FormControlLabel,
  LinearProgress,
  Link,
  MenuItem,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, batchReportUrl, type Batch, type BatchSummary, type BatchTable, type Skill } from "../../api";
import { DRIVE_VERSION, atLeast, toExtension } from "../../extension";
import { t } from "../../i18n";
import { messageOf, useNotify } from "../../notify";
import { when } from "../../words";

const MAX_FILE = 5 * 1024 * 1024;
const SHOWN_ROWS = 50;

const STATUS: Record<string, { label: string; color: "default" | "info" | "success" | "warning" | "error" }> = {
  waiting: { label: "Waiting", color: "default" },
  running: { label: "Running", color: "info" },
  done: { label: "Done", color: "success" },
  stopped: { label: "Stopped", color: "warning" },
  expired: { label: "No answer in time", color: "warning" },
  failed: { label: "Failed", color: "error" },
};

function StatusChip({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, color: "default" as const };
  return <Chip size="small" color={s.color} variant={status === "waiting" ? "outlined" : "filled"} label={t(s.label)} />;
}

function readFile(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(",", 2)[1] ?? "");
    r.onerror = () => reject(new Error("I couldn't read that file."));
    r.readAsDataURL(f);
  });
}

/** Repeat the skill for each row of a table: one run per row, one after another. */
export function BatchCard({ skill }: { skill: Skill }) {
  const say = useNotify();
  const variables = Object.entries(skill.variables ?? {});
  const [table, setTable] = useState<BatchTable | null>(null);
  const [mapping, setMapping] = useState<Record<string, string | null>>({});
  const [source, setSource] = useState("");
  const [sheets, setSheets] = useState<string[]>([]);
  const [link, setLink] = useState("");
  const [show, setShow] = useState(true);
  const [inChrome, setInChrome] = useState(false);
  const [extId, setExtId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [list, setList] = useState<BatchSummary[]>([]);
  const [open, setOpen] = useState<Batch | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api
      .sheets()
      .then((s) => setSheets(s.filter((x) => x.rows > 0).map((x) => x.name)))
      .catch(() => {});
    api
      .extension()
      .then((e) => setExtId(e.connected && e.id && atLeast(e.installed, DRIVE_VERSION) ? e.id : null))
      .catch(() => {});
  }, []);

  const load = useCallback(async () => {
    try {
      const got = (await api.batches(skill.name)).batches;
      setList(got);
      const latest = got[0];
      if (latest) setOpen(await api.batch(latest.id));
    } catch {
      setList([]);
    }
  }, [skill.name]);

  const running = list.some((b) => b.status === "running" || b.status === "waiting");
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => document.visibilityState === "visible" && void load(), running ? 3000 : 15000);
    return () => window.clearInterval(timer);
  }, [load, running]);

  async function read(body: Parameters<typeof api.batchTable>[1], label: string) {
    setBusy(true);
    setError("");
    try {
      const got = await api.batchTable(skill.name, body);
      setTable(got);
      setMapping(got.mapping);
      setSource(label);
    } catch (err) {
      setTable(null);
      setError(t(messageOf(err)));
    } finally {
      setBusy(false);
    }
  }

  async function pickFile(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_FILE) {
      setError(t("That file is too big: at most 5 MB."));
      return;
    }
    try {
      await read({ source: "file", name: f.name, content: await readFile(f) }, f.name);
    } catch (err) {
      setError(t(messageOf(err)));
    }
  }

  async function start() {
    if (!table) return;
    setBusy(true);
    setError("");
    try {
      if (inChrome && extId) {
        const hosts = skill.allowedHosts ?? [];
        const r = await toExtension<{ ok: boolean; needs?: string[] }>(extId, { kind: "walaa-drive", hosts });
        if (r?.needs?.length) {
          await toExtension(extId, { kind: "walaa-allow", hosts: r.needs, for: "skill" }).catch(() => {});
          setError(t("Allow these sites for Walaa in the Chrome tab that opened, then start again."));
          return;
        }
      }
      await api.startBatch(skill.name, {
        rows: table.rows,
        mapping,
        columns: table.columns,
        in_chrome: inChrome && !!extId,
        show,
      });
      say(t("Started: one run for each row."));
      setTable(null);
      await load();
    } catch (err) {
      setError(t(messageOf(err)));
    } finally {
      setBusy(false);
    }
  }

  async function stop(id: string) {
    try {
      await api.stopBatch(id);
      say(t("Stopping after the row that is running now."));
      await load();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  async function again(id: string) {
    try {
      await api.batchAgain(id);
      say(t("Started again, with the rows that didn't finish."));
      await load();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  const used = Object.values(mapping).filter(Boolean).length;
  const label = (key: string) => skill.variables[key]?.label || key;

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        <TableRowsOutlined fontSize="small" color="primary" />
        <Typography variant="h6">{t("Repeat for each row")}</Typography>
      </Stack>
      {!variables.length ? (
        <Typography variant="body2" color="text.secondary">
          {t("This skill has no values to change (like a name or an amount), so there is nothing to take from a table.")}
        </Typography>
      ) : (
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            {t(
              "Give Walaa a table (Excel, CSV or a sheet): it does the skill once for each row, with that row's values, one after another. It still asks you before anything that sends, pays or deletes.",
            )}
          </Typography>
          {!table && (
            <Stack spacing={1}>
              <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", gap: 1 }}>
                <Button variant="outlined" disabled={busy || running} onClick={() => picker.current?.click()}>
                  {t("Choose a file (Excel or CSV)")}
                </Button>
                {sheets.length > 0 && (
                  <TextField
                    select
                    size="small"
                    label={t("Or one of Walaa's sheets")}
                    value=""
                    disabled={busy || running}
                    onChange={(e) => void read({ source: "sheet", name: e.target.value }, e.target.value)}
                    sx={{ minWidth: 200 }}
                  >
                    {sheets.map((s) => (
                      <MenuItem key={s} value={s}>
                        {s}
                      </MenuItem>
                    ))}
                  </TextField>
                )}
              </Stack>
              <Stack direction="row" spacing={1}>
                <TextField
                  size="small"
                  fullWidth
                  label={t("Or a Google Sheet link")}
                  value={link}
                  disabled={busy || running}
                  onChange={(e) => setLink(e.target.value)}
                />
                <Button
                  disabled={busy || running || !link.trim()}
                  onClick={() => void read({ source: "google", link: link.trim() }, t("Google Sheet"))}
                >
                  {t("Read it")}
                </Button>
              </Stack>
              <input
                ref={picker}
                type="file"
                hidden
                accept=".csv,.tsv,.txt,.xlsx"
                onChange={(e) => {
                  void pickFile(e.target.files?.[0]);
                  e.target.value = "";
                }}
              />
              {running && (
                <Typography variant="body2" color="text.secondary">
                  {t("Walaa is going through a table now: wait for it, or stop it below.")}
                </Typography>
              )}
            </Stack>
          )}
          {busy && <LinearProgress />}
          {table && (
            <Stack spacing={1.5}>
              <Typography variant="body2" sx={{ fontWeight: 600 }} dir="auto">
                {t("{name}: {n} rows", { name: source, n: table.rows.length })}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {t("Which column fills each value?")}
              </Typography>
              {variables.map(([key]) => (
                <TextField
                  key={key}
                  select
                  size="small"
                  label={label(key)}
                  value={mapping[key] ?? ""}
                  onChange={(e) => setMapping({ ...mapping, [key]: e.target.value || null })}
                >
                  <MenuItem value="">
                    <em>{t("Keep the skill's own value")}</em>
                  </MenuItem>
                  {table.columns.map((c) => (
                    <MenuItem key={c} value={c} dir="auto">
                      {c}
                    </MenuItem>
                  ))}
                </TextField>
              ))}
              {used > 0 && (
                <Box sx={{ overflowX: "auto" }}>
                  <Typography variant="caption" color="text.secondary">
                    {t("The first rows, as Walaa will use them:")}
                  </Typography>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>#</TableCell>
                        {variables
                          .filter(([k]) => mapping[k])
                          .map(([k]) => (
                            <TableCell key={k}>{label(k)}</TableCell>
                          ))}
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {table.rows.slice(0, 3).map((r, i) => (
                        <TableRow key={i}>
                          <TableCell>{i + 1}</TableCell>
                          {variables
                            .filter(([k]) => mapping[k])
                            .map(([k]) => (
                              <TableCell key={k} dir="auto">
                                {r[mapping[k]!] ?? ""}
                              </TableCell>
                            ))}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              )}
              {extId && (
                <FormControlLabel
                  control={<Checkbox checked={inChrome} onChange={(e) => setInChrome(e.target.checked)} />}
                  label={t("Run it in my Chrome (my own sessions, with the Walaa extension)")}
                />
              )}
              {!inChrome && (
                <FormControlLabel
                  control={<Checkbox checked={show} onChange={(e) => setShow(e.target.checked)} />}
                  label={t("Show the browser while it works")}
                />
              )}
              <Stack direction="row" spacing={1}>
                <Button variant="contained" disabled={busy || !used} onClick={start}>
                  {t("Start: {n} runs", { n: table.rows.length })}
                </Button>
                <Button disabled={busy} onClick={() => setTable(null)}>
                  {t("Cancel")}
                </Button>
              </Stack>
            </Stack>
          )}
          {error && <Alert severity="error">{error}</Alert>}
          {open && <BatchProgress batch={open} onStop={stop} onAgain={again} />}
          {list.length > 1 && (
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">
                {t("Earlier tables")}
              </Typography>
              {list.slice(1, 6).map((b) => (
                <Stack key={b.id} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                  <StatusChip status={b.status} />
                  <Typography variant="body2">
                    {t("{done} of {n} done", { done: b.counts.done ?? 0, n: b.rows })} · {when(b.createdAt)}
                  </Typography>
                  <Button size="small" href={batchReportUrl(b.id)}>
                    {t("Report")}
                  </Button>
                </Stack>
              ))}
            </Stack>
          )}
        </Stack>
      )}
    </Paper>
  );
}

function BatchProgress({
  batch,
  onStop,
  onAgain,
}: {
  batch: Batch;
  onStop: (id: string) => void;
  onAgain: (id: string) => void;
}) {
  const total = batch.rows.length;
  const done = batch.rows.filter((r) => r.status === "done").length;
  const finished = batch.rows.filter((r) => !["waiting", "running"].includes(r.status)).length;
  const live = batch.status === "running" || batch.status === "waiting";
  const keys = Object.keys(batch.mapping);
  const reads = [...new Set(batch.rows.flatMap((r) => Object.keys(r.read ?? {})))].slice(0, 2);
  const found = batch.rows.some((r) => r.found?.length || r.page);
  return (
    <Box sx={{ borderTop: 1, borderColor: "divider", pt: 1.5 }}>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1, flexWrap: "wrap", gap: 1 }}>
        <StatusChip status={batch.status} />
        <Typography variant="body2" sx={{ flexGrow: 1 }}>
          {t("{done} of {n} done", { done, n: total })} · {when(batch.createdAt)}
        </Typography>
        {live && (
          <Button size="small" color="error" onClick={() => onStop(batch.id)}>
            {t("Stop")}
          </Button>
        )}
        {!live && done < total && (
          <Button size="small" onClick={() => onAgain(batch.id)}>
            {t("Run the rows that didn't finish")}
          </Button>
        )}
        <Button size="small" href={batchReportUrl(batch.id)}>
          {t("Download the report")}
        </Button>
      </Stack>
      {live && <LinearProgress variant="determinate" value={total ? (finished / total) * 100 : 0} sx={{ mb: 1 }} />}
      <Box sx={{ overflowX: "auto", maxHeight: 360 }}>
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell>#</TableCell>
              {keys.map((k) => (
                <TableCell key={k}>{k}</TableCell>
              ))}
              {reads.map((k) => (
                <TableCell key={k}>{k}</TableCell>
              ))}
              {found && <TableCell>{t("Found")}</TableCell>}
              <TableCell>{t("Result")}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {batch.rows.slice(0, SHOWN_ROWS).map((r) => (
              <TableRow key={r.n} selected={batch.current === r.n}>
                <TableCell>{r.n}</TableCell>
                {keys.map((k) => (
                  <TableCell key={k} dir="auto">
                    {r.values[k]}
                  </TableCell>
                ))}
                {reads.map((k) => (
                  <TableCell key={k} dir="auto">
                    {r.read?.[k] ?? ""}
                  </TableCell>
                ))}
                {found && (
                  <TableCell dir="auto" sx={{ maxWidth: 280 }}>
                    {(r.found?.length ? r.found : r.page ? [{ text: r.page.title || r.page.url, url: r.page.url }] : []).map(
                      (f, i) => (
                        <Box key={i} sx={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          <Link href={f.url} target="_blank" rel="noreferrer" variant="body2" title={f.text}>
                            {f.text}
                          </Link>
                        </Box>
                      ),
                    )}
                  </TableCell>
                )}
                <TableCell title={r.error}>
                  <StatusChip status={r.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Box>
      {total > SHOWN_ROWS && (
        <Typography variant="caption" color="text.secondary">
          {t("…and {n} more rows: they are all in the report.", { n: total - SHOWN_ROWS })}
        </Typography>
      )}
    </Box>
  );
}
