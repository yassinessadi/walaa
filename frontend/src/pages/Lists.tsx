import AddOutlined from "@mui/icons-material/AddOutlined";
import ChecklistOutlined from "@mui/icons-material/ChecklistOutlined";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import NoteAltOutlined from "@mui/icons-material/NoteAltOutlined";
import TableChartOutlined from "@mui/icons-material/TableChartOutlined";
import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  CardActionArea,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Link,
  MenuItem,
  Skeleton,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate, useParams } from "react-router";
import { api, slug, type ListInfo, type ListItem, type MyList, type NoteInfo } from "../api";
import { useConfirm } from "../components/Confirm";
import { messageOf, useNotify } from "../notify";
import { plural, when } from "../words";
import { t } from "../i18n";

/** Statuses a new list can start with. */
const KINDS: { label: string; statuses: string[] }[] = [
  { label: "To do · doing · done", statuses: ["to do", "doing", "done"] },
  { label: "To watch · watching · watched", statuses: ["to watch", "watching", "watched"] },
  { label: "To read · reading · read", statuses: ["to read", "reading", "read"] },
  { label: "To buy · bought", statuses: ["to buy", "bought"] },
];

const HIDDEN = new Set(["id", "status", "added", "title", "name", "text", "url", "link"]);
const titleOf = (i: ListItem) => String(i.title ?? i.name ?? i.text ?? i.url ?? i.link ?? t("(no title)"));
const linkOf = (i: ListItem) => {
  const u = String(i.url ?? i.link ?? "");
  return /^https?:\/\//.test(u) ? u : "";
};

/** A name for a new note: from its title, or the date when the title has no Latin letters. */
function noteName(title: string) {
  return slug(title) || `note-${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")}`;
}

function NewList({ open, onClose, onMade }: { open: boolean; onClose: () => void; onMade: (l: MyList) => void }) {
  const [title, setTitle] = useState("");
  const [kind, setKind] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function make() {
    setBusy(true);
    setError("");
    try {
      onMade(await api.makeList(title.trim(), KINDS[kind].statuses));
      setTitle("");
    } catch (err) {
      setError(messageOf(err));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="xs">
      <DialogTitle>{t("New list")}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          <TextField
            autoFocus
            label={t("Title")}
            placeholder={t("My anime")}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && title.trim() && make()}
          />
          <TextField select label={t("Each item is")} value={kind} onChange={(e) => setKind(Number(e.target.value))}>
            {KINDS.map((k, i) => (
              <MenuItem key={k.label} value={i}>
                {t(k.label)}
              </MenuItem>
            ))}
          </TextField>
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose}>{t("Cancel")}</Button>
        <Button variant="contained" disabled={busy || !title.trim()} onClick={make}>
          {t("Make it")}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

function ListView({ name, onChanged, onGone }: { name: string; onChanged: () => void; onGone: () => void }) {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [list, setList] = useState<MyList | null>(null);
  const [error, setError] = useState("");
  const [show, setShow] = useState("");
  const [adding, setAdding] = useState("");

  const load = useCallback(() => {
    api
      .list(name)
      .then((l) => {
        setList(l);
        setError("");
      })
      .catch((err) => setError(messageOf(err)));
  }, [name]);
  useEffect(() => {
    setList(null);
    setShow("");
    load();
  }, [load]);

  async function act(work: () => Promise<unknown>, done?: string) {
    try {
      await work();
      if (done) say(done);
      load();
      onChanged();
    } catch (err) {
      say(messageOf(err), true);
    }
  }

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!list) return <Skeleton variant="rounded" height={240} />;
  const counts = Object.fromEntries(list.statuses.map((s) => [s, list.items.filter((i) => i.status === s).length]));
  const shown = list.items.filter((i) => !show || i.status === show);

  return (
    <Card variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 } }}>
      {dialog}
      <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography variant="h6">{list.title}</Typography>
          <Typography variant="body2" color="text.secondary">
            {list.about || `Walaa adds to it with: use tool lists.add with list = "${list.name}", items = …`}
          </Typography>
        </Box>
        <Tooltip title={t("Delete this list")}>
          <IconButton
            aria-label={t("Delete list")}
            onClick={() =>
              ask({
                title: t("Delete {name}?", { name: list.title }),
                text: t("Its {items} go to the trash with it (Settings → Other puts it back).", {
                  items: plural(list.items.length, "item"),
                }),
                label: t("Delete"),
                onYes: () =>
                  act(() => api.deleteList(list.name), t("{name} is in the trash.", { name: list.title })).then(onGone),
              })
            }
          >
            <DeleteOutlineOutlined />
          </IconButton>
        </Tooltip>
      </Stack>

      <Stack direction="row" spacing={1} sx={{ my: 2, flexWrap: "wrap", rowGap: 1 }}>
        <Chip label={t("All {n}", { n: list.items.length })} color={show ? "default" : "primary"} onClick={() => setShow("")} />
        {list.statuses.map((s) => (
          <Chip
            key={s}
            label={`${t(s)} ${counts[s]}`}
            color={show === s ? "primary" : "default"}
            variant={show === s ? "filled" : "outlined"}
            onClick={() => setShow(s)}
          />
        ))}
      </Stack>

      <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
        <TextField
          size="small"
          fullWidth
          placeholder={t("Add a title…")}
          value={adding}
          onChange={(e) => setAdding(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && adding.trim()) {
              const text = adding.trim();
              setAdding("");
              act(() => api.addItems(list.name, [text]));
            }
          }}
        />
        <Button
          variant="outlined"
          startIcon={<AddOutlined />}
          disabled={!adding.trim()}
          onClick={() => {
            const text = adding.trim();
            setAdding("");
            act(() => api.addItems(list.name, [text]));
          }}
        >
          {t("Add")}
        </Button>
      </Stack>

      {shown.length === 0 && (
        <Typography color="text.secondary" sx={{ py: 3, textAlign: "center" }}>
          {list.items.length
            ? t("Nothing is “{status}”.", { status: t(show) })
            : t("Empty for now. Add a title above, or let a bloc fill it.")}
        </Typography>
      )}
      <Stack spacing={1}>
        {shown.map((i) => {
          const link = linkOf(i);
          const extra = Object.entries(i).filter(([k, v]) => !HIDDEN.has(k) && v !== null && v !== "");
          return (
            <Box
              key={i.id}
              sx={{
                display: "grid",
                gridTemplateColumns: { xs: "minmax(0, 1fr) auto", sm: "minmax(0, 1fr) 150px auto" },
                gap: 1,
                alignItems: "center",
                p: 1.25,
                borderRadius: 2,
                border: 1,
                borderColor: "divider",
                opacity: i.status === list.statuses[list.statuses.length - 1] ? 0.7 : 1,
              }}
            >
              <Box sx={{ minWidth: 0 }}>
                <Stack direction="row" spacing={0.5} sx={{ alignItems: "center" }}>
                  <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{titleOf(i)}</Typography>
                  {link && (
                    <IconButton
                      size="small"
                      component={Link}
                      href={link}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={t("Open link")}
                    >
                      <OpenInNewOutlined fontSize="inherit" />
                    </IconButton>
                  )}
                </Stack>
                {extra.length > 0 && (
                  <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
                    {extra
                      .slice(0, 5)
                      .map(([k, v]) => `${k}: ${String(v).slice(0, 80)}`)
                      .join(" · ")}
                  </Typography>
                )}
                <Typography variant="caption" color="text.secondary">
                  added {when(i.added)}
                </Typography>
              </Box>
              <TextField
                select
                size="small"
                value={i.status}
                onChange={(e) => act(() => api.changeItem(list.name, i.id, { status: e.target.value }))}
                sx={{ gridColumn: { xs: "1 / -1", sm: "auto" }, gridRow: { xs: 2, sm: "auto" } }}
                slotProps={{ htmlInput: { "aria-label": t("Status of {name}", { name: titleOf(i) }) } }}
              >
                {list.statuses.map((s) => (
                  <MenuItem key={s} value={s}>
                    {t(s)}
                  </MenuItem>
                ))}
              </TextField>
              <Tooltip title={t("Remove")}>
                <IconButton
                  aria-label={t("Remove {name}", { name: titleOf(i) })}
                  onClick={() => act(() => api.removeItem(list.name, i.id))}
                >
                  <DeleteOutlineOutlined fontSize="small" />
                </IconButton>
              </Tooltip>
            </Box>
          );
        })}
      </Stack>
    </Card>
  );
}

function NoteView({ name, onChanged, onGone }: { name: string; onChanged: () => void; onGone: () => void }) {
  const say = useNotify();
  const [ask, dialog] = useConfirm();
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const isNew = saved === "";

  useEffect(() => {
    setSaved(null);
    api
      .note(name)
      .then((n) => {
        setSaved(n.text);
        setText(n.text);
        setError("");
      })
      .catch(() => {
        // a new note: nothing saved yet
        setSaved("");
        setText("");
      });
  }, [name]);

  async function save() {
    try {
      await api.saveNote(name, text);
      setSaved(text.trim() + "\n");
      setText(text.trim() + "\n");
      say(t("Saved."));
      onChanged();
    } catch (err) {
      setError(messageOf(err));
    }
  }

  if (saved === null) return <Skeleton variant="rounded" height={240} />;
  return (
    <Card variant="outlined" sx={{ p: { xs: 1.5, sm: 2.5 } }}>
      {dialog}
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6" sx={{ flex: 1, minWidth: 0, overflowWrap: "anywhere" }}>
          {name}
        </Typography>
        <Button variant="contained" disabled={!text.trim() || text === saved} onClick={save}>
          {t("Save")}
        </Button>
        {!isNew && (
          <Tooltip title={t("Delete this note")}>
            <IconButton
              aria-label={t("Delete note")}
              onClick={() =>
                ask({
                  title: t("Delete the note {name}?", { name }),
                  text: t("It goes to the trash (Settings → Other puts it back)."),
                  label: t("Delete"),
                  onYes: async () => {
                    try {
                      await api.deleteNote(name);
                      say(t("{name} is in the trash.", { name: name }));
                      onChanged();
                      onGone();
                    } catch (err) {
                      say(messageOf(err), true);
                    }
                  },
                })
              }
            >
              <DeleteOutlineOutlined />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      {error && (
        <Alert severity="error" sx={{ mb: 1 }}>
          {error}
        </Alert>
      )}
      <TextField
        fullWidth
        multiline
        minRows={12}
        maxRows={30}
        placeholder={t("Write here. Walaa adds to notes with: use tool notes.write with note = …, text = …")}
        value={text}
        onChange={(e) => setText(e.target.value)}
        slotProps={{ input: { sx: { fontFamily: "inherit", lineHeight: 1.7 } } }}
      />
    </Card>
  );
}

function Side({
  title,
  icon,
  children,
  onAdd,
  addLabel,
}: {
  title: string;
  icon: ReactNode;
  children: ReactNode;
  onAdd?: () => void;
  addLabel?: string;
}) {
  return (
    <Box>
      <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
        {icon}
        <Typography variant="overline" sx={{ flex: 1, lineHeight: 1.5 }}>
          {title}
        </Typography>
        {onAdd && (
          <Tooltip title={addLabel}>
            <IconButton size="small" aria-label={addLabel} onClick={onAdd}>
              <AddOutlined fontSize="small" />
            </IconButton>
          </Tooltip>
        )}
      </Stack>
      <Stack spacing={1}>{children}</Stack>
    </Box>
  );
}

function Entry({ active, title, sub, onClick }: { active: boolean; title: string; sub: string; onClick: () => void }) {
  return (
    <Card
      variant="outlined"
      sx={{ borderColor: active ? "primary.main" : "divider", bgcolor: active ? "action.selected" : undefined }}
    >
      <CardActionArea onClick={onClick} sx={{ px: 1.5, py: 1 }}>
        <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{title}</Typography>
        <Typography variant="caption" color="text.secondary" sx={{ display: "block", overflowWrap: "anywhere" }}>
          {sub}
        </Typography>
      </CardActionArea>
    </Card>
  );
}

/** Your lists (anime to watch, things to buy…) and notes: what Walaa keeps after you checked it. */
export default function Lists() {
  const { name, note } = useParams();
  const go = useNavigate();
  const [data, setData] = useState<{ lists: ListInfo[]; notes: NoteInfo[] } | null>(null);
  const [error, setError] = useState("");
  const [making, setMaking] = useState(false);
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  const [sheets, setSheets] = useState<{ name: string; rows: number }[]>([]);
  const say = useNotify();
  const [ask, dialog] = useConfirm();

  const load = useCallback(() => {
    api
      .sheets()
      .then(setSheets)
      .catch(() => setSheets([]));
    api
      .lists()
      .then((d) => {
        setData(d);
        setError("");
      })
      .catch((err) => setError(messageOf(err)));
  }, []);
  useEffect(load, [load]);

  const first = useMemo(() => data?.lists[0]?.name, [data]);
  const showing = name || (!note && first) || "";

  return (
    <Stack spacing={2}>
      {dialog}
      <Box>
        <Typography variant="h5">{t("Lists & notes")}</Typography>
        <Typography color="text.secondary">
          {t(
            "What Walaa keeps for you after you checked it: an anime list, things to buy, notes it wrote. All on this computer.",
          )}
        </Typography>
      </Box>
      {error && <Alert severity="error">{t("Can't reach Walaa: {error}", { error: error })}</Alert>}
      <NewList
        open={making}
        onClose={() => setMaking(false)}
        onMade={(l) => {
          setMaking(false);
          load();
          go(`/lists/${l.name}`);
        }}
      />
      <Dialog open={noteDraft !== null} onClose={() => setNoteDraft(null)} fullWidth maxWidth="xs">
        <DialogTitle>{t("New note")}</DialogTitle>
        <DialogContent>
          <TextField
            autoFocus
            fullWidth
            label={t("Title")}
            placeholder={t("Ideas for the trip")}
            sx={{ mt: 1 }}
            value={noteDraft ?? ""}
            onChange={(e) => setNoteDraft(e.target.value)}
            helperText={noteDraft ? t("Saved as {name}", { name: `${noteName(noteDraft)}.md` }) : " "}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setNoteDraft(null)}>{t("Cancel")}</Button>
          <Button
            variant="contained"
            disabled={!noteDraft?.trim()}
            onClick={() => {
              const n = noteName(noteDraft ?? "");
              setNoteDraft(null);
              go(`/notes/${n}`);
            }}
          >
            {t("Start writing")}
          </Button>
        </DialogActions>
      </Dialog>

      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: { xs: "minmax(0, 1fr)", md: "minmax(0, 260px) minmax(0, 1fr)" },
          gap: 2.5,
          alignItems: "start",
        }}
      >
        <Stack spacing={3}>
          <Side
            title={t("Lists")}
            icon={<ChecklistOutlined fontSize="small" color="primary" />}
            onAdd={() => setMaking(true)}
            addLabel={t("New list")}
          >
            {!data && <Skeleton variant="rounded" height={56} />}
            {data?.lists.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                {t("No lists yet.")}
              </Typography>
            )}
            {data?.lists.map((l) => (
              <Entry
                key={l.name}
                active={showing === l.name}
                title={l.title}
                sub={`${plural(l.count, "item")} · ${l.statuses.join(" / ")}`}
                onClick={() => go(`/lists/${l.name}`)}
              />
            ))}
          </Side>
          <Side
            title={t("Notes")}
            icon={<NoteAltOutlined fontSize="small" color="primary" />}
            onAdd={() => setNoteDraft("")}
            addLabel={t("New note")}
          >
            {data?.notes.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                {t("No notes yet.")}
              </Typography>
            )}
            {data?.notes.map((n) => (
              <Entry
                key={n.name}
                active={note === n.name}
                title={n.name}
                sub={n.start || "(empty)"}
                onClick={() => go(`/notes/${n.name}`)}
              />
            ))}
          </Side>
          {sheets.length > 0 && (
            <Side title={t("Sheets")} icon={<TableChartOutlined fontSize="small" color="primary" />}>
              {sheets.map((x) => (
                <Card key={x.name} variant="outlined" sx={{ display: "flex", alignItems: "center" }}>
                  <CardActionArea
                    component="a"
                    href={`/sheets/${encodeURIComponent(x.name)}/download`}
                    sx={{ px: 1.5, py: 1, flex: 1, minWidth: 0 }}
                  >
                    <Typography sx={{ fontWeight: 600, overflowWrap: "anywhere" }}>{x.name}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: "block" }}>
                      {t("{plural} · download (opens in Excel)", { plural: plural(x.rows, "row") })}
                    </Typography>
                  </CardActionArea>
                  <Tooltip title={t("Delete this sheet")}>
                    <IconButton
                      size="small"
                      aria-label={t("Delete this sheet")}
                      sx={{ mx: 0.5 }}
                      onClick={() =>
                        ask({
                          title: t("Delete {name}?", { name: x.name }),
                          text: t("Its {rows} go to the trash with it (Settings → Other puts it back).", {
                            rows: plural(x.rows, "row"),
                          }),
                          label: t("Delete"),
                          onYes: () =>
                            api
                              .deleteSheet(x.name)
                              .then(() => say(t("{name} is in the trash.", { name: x.name })))
                              .catch((err) => say(messageOf(err), true))
                              .finally(load),
                        })
                      }
                    >
                      <DeleteOutlineOutlined fontSize="small" />
                    </IconButton>
                  </Tooltip>
                </Card>
              ))}
            </Side>
          )}
        </Stack>

        <Box sx={{ minWidth: 0 }}>
          {note ? (
            <NoteView name={note} onChanged={load} onGone={() => go("/lists")} />
          ) : showing ? (
            <ListView name={showing} onChanged={load} onGone={() => go("/lists")} />
          ) : (
            data && (
              <Card variant="outlined" sx={{ p: 3 }}>
                <Typography variant="h6" gutterBottom>
                  {t("Start a list")}
                </Typography>
                <Typography color="text.secondary" sx={{ mb: 2 }}>
                  {t(
                    "Make one here, or let Walaa fill it: the Blocs editor has an example that finds the best anime of the year, lets you check the list, then adds what you kept to “My anime”.",
                  )}
                </Typography>
                <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
                  <Button variant="contained" startIcon={<AddOutlined />} onClick={() => setMaking(true)}>
                    {t("New list")}
                  </Button>
                  <Button onClick={() => go("/editor")}>{t("Open the Blocs editor")}</Button>
                </Stack>
              </Card>
            )
          )}
        </Box>
      </Box>
    </Stack>
  );
}
