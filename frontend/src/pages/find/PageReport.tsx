import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  LinearProgress,
  Link,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useState } from "react";
import { api, reportFileUrl, type GivenPage, type PageReport, type ReportSummary } from "../../api";
import { t } from "../../i18n";
import { messageOf } from "../../notify";
import { when } from "../../words";

/** One report: its summary, key points and table, with the files to download. */
export function ReportView({ report }: { report: PageReport }) {
  return (
    <Stack spacing={1.5}>
      <Typography variant="subtitle1" sx={{ fontWeight: 600 }} dir="auto">
        {report.title}
      </Typography>
      {report.question && (
        <Typography variant="body2" color="text.secondary" dir="auto">
          {t("You asked: {q}", { q: report.question })}
        </Typography>
      )}
      <Typography variant="body2" dir="auto" sx={{ whiteSpace: "pre-wrap" }}>
        {report.summary}
      </Typography>
      {report.points.length > 0 && (
        <Box component="ul" sx={{ my: 0, pl: 3 }}>
          {report.points.map((p, i) => (
            <Typography component="li" variant="body2" key={i} dir="auto">
              {p}
            </Typography>
          ))}
        </Box>
      )}
      {report.table.rows.length > 0 && (
        <Box sx={{ overflowX: "auto", maxHeight: 360 }}>
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                {report.table.columns.map((c) => (
                  <TableCell key={c} dir="auto">
                    {c}
                  </TableCell>
                ))}
              </TableRow>
            </TableHead>
            <TableBody>
              {report.table.rows.map((row, i) => (
                <TableRow key={i}>
                  {row.map((cell, j) => (
                    <TableCell key={j} dir="auto">
                      {cell}
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Box>
      )}
      {report.cut && (
        <Typography variant="caption" color="text.secondary">
          {t("The page was long: Walaa read its start.")}
        </Typography>
      )}
      <Stack direction="row" spacing={1}>
        <Button size="small" variant="outlined" href={reportFileUrl(report.id, "csv")}>
          {t("Download for Excel (CSV)")}
        </Button>
        <Button size="small" href={reportFileUrl(report.id, "md")}>
          {t("Download as text (Markdown)")}
        </Button>
        <Button size="small" component={Link} href={report.url} target="_blank" rel="noreferrer">
          {t("Open the page")}
        </Button>
      </Stack>
    </Stack>
  );
}

/** Read this page and report: ask about a page you gave Walaa (or leave it empty for a summary). */
export default function PageReportDialog({ page, onClose }: { page: GivenPage | null; onClose: () => void }) {
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [report, setReport] = useState<PageReport | null>(null);
  const [earlier, setEarlier] = useState<ReportSummary[]>([]);

  useEffect(() => {
    if (!page) return;
    setQuestion("");
    setError("");
    setReport(null);
    api
      .reports()
      .then((all) => setEarlier(all.filter((r) => r.url === page.url)))
      .catch(() => setEarlier([]));
  }, [page]);

  async function go() {
    if (!page) return;
    setBusy(true);
    setError("");
    try {
      setReport(await api.pageReport(page.id, question.trim()));
    } catch (err) {
      setError(t(messageOf(err)));
    } finally {
      setBusy(false);
    }
  }

  async function open(id: string) {
    try {
      setReport(await api.report(id));
    } catch (err) {
      setError(t(messageOf(err)));
    }
  }

  return (
    <Dialog open={!!page} onClose={busy ? undefined : onClose} fullWidth maxWidth="md">
      <DialogTitle>{t("Read this page and report")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <Typography variant="body2" color="text.secondary" dir="auto">
            {page?.title}
          </Typography>
          <TextField
            fullWidth
            size="small"
            label={t("What do you want to know? (empty: sum it up)")}
            placeholder={t("e.g. list the products with their prices")}
            value={question}
            disabled={busy}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !busy && void go()}
          />
          {busy && <LinearProgress />}
          {error && <Alert severity="error">{error}</Alert>}
          {report && <ReportView report={report} />}
          {!report && earlier.length > 0 && (
            <Stack spacing={0.5}>
              <Typography variant="caption" color="text.secondary">
                {t("Earlier reports on this page")}
              </Typography>
              {earlier.slice(0, 5).map((r) => (
                <Link key={r.id} component="button" type="button" variant="body2" onClick={() => void open(r.id)} dir="auto">
                  {r.question || r.title} · {when(new Date(r.at).toISOString())}
                </Link>
              ))}
            </Stack>
          )}
          <Typography variant="caption" color="text.secondary">
            {t(
              "The page's text goes to the AI chosen in Settings (with a local model it stays on this computer). It answers from the page only.",
            )}
          </Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={busy}>
          {t("Close")}
        </Button>
        <Button variant="contained" onClick={() => void go()} disabled={busy || !page}>
          {report ? t("Ask again") : t("Read it")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
