import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import DescriptionOutlined from "@mui/icons-material/DescriptionOutlined";
import SearchRounded from "@mui/icons-material/SearchRounded";
import UploadFileOutlined from "@mui/icons-material/UploadFileOutlined";
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  List,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type AgentNote, type NoteHit } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { useAsk } from "../../components/Confirm";

const KINDS = [".md", ".txt", ".csv", ".json"];

/** A file name the server takes: letters, digits, spaces and - _ ( ), ending in .md .txt .csv .json (.md if none). */
function fileName(title: string): string {
  const m = title.trim().match(/\.(md|txt|csv|json)$/i);
  const ext = m ? m[0].toLowerCase() : ".md";
  const base = (m ? title.trim().slice(0, -m[0].length) : title)
    .replace(/[^\w\- ()\u0600-\u06FF]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 70);
  return base ? base + ext : "";
}

/** The words of the question, marked in a found part. */
function Marked({ text, question }: { text: string; question: string }) {
  const words = question
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2);
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "giu");
  return (
    <>
      {text.split(re).map((part, i) =>
        i % 2 ? (
          <Box key={i} component="mark" sx={{ bgcolor: "warning.light", color: "inherit", borderRadius: 0.5, px: 0.25 }}>
            {part}
          </Box>
        ) : (
          part
        ),
      )}
    </>
  );
}

/** The agent's knowledge: notes it looks things up in, and a box to see what it would find, as you type. */
export default function Knowledge({ agent }: { agent: string | null }) {
  const [ask, asking] = useAsk();
  const say = useNotify();
  const [notes, setNotes] = useState<AgentNote[] | null>(null);
  const [edit, setEdit] = useState<{ file: string; text: string; isNew: boolean } | null>(null);
  const [question, setQuestion] = useState("");
  const [hits, setHits] = useState<NoteHit[] | null>(null);
  const upload = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    if (agent)
      api
        .agentNotes(agent)
        .then(setNotes)
        .catch(() => setNotes([]));
  }, [agent]);
  useEffect(load, [load]);

  // what it would find, as you type
  useEffect(() => {
    if (!agent || !question.trim()) return setHits(null);
    let gone = false;
    const id = setTimeout(() => {
      api
        .searchAgentNotes(agent, question)
        .then((h) => !gone && setHits(h))
        .catch(() => !gone && setHits([]));
    }, 200);
    return () => {
      gone = true;
      clearTimeout(id);
    };
  }, [agent, question, notes]);

  if (!agent)
    return (
      <Alert severity="info" variant="outlined">
        Save the agent first, then give it notes: your prices, your FAQ, how you like answers written…
      </Alert>
    );

  const save = async () => {
    if (!edit) return;
    const file = edit.isNew ? fileName(edit.file) : edit.file;
    if (!file) return say("Give the note a name", true);
    try {
      await api.saveAgentNote(agent, file, edit.text);
      setEdit(null);
      say(`Saved ${file}`);
      load();
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const remove = async (file: string) => {
    if (
      !(await ask({
        title: `Move ${file} to the trash?`,
        text: "You can bring it back from Settings → Trash.",
        label: "Move to the trash",
        danger: true,
      }))
    )
      return;
    try {
      await api.deleteAgentNote(agent, file);
      say(`${file} is in the trash`);
      load();
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const open = async (file: string) => {
    try {
      const n = await api.agentNote(agent, file);
      setEdit({ file, text: n.text, isNew: false });
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const addFiles = async (files: FileList | null) => {
    let added = 0;
    for (const f of Array.from(files ?? [])) {
      if (!KINDS.some((k) => f.name.toLowerCase().endsWith(k))) {
        say(`${f.name}: only ${KINDS.join(" ")} files`, true);
        continue;
      }
      try {
        await api.saveAgentNote(agent, fileName(f.name), await f.text());
        added++;
      } catch (err) {
        say(`${f.name}: ${messageOf(err)}`, true);
      }
    }
    if (added) say(`Added ${added} note${added > 1 ? "s" : ""}`);
    if (upload.current) upload.current.value = "";
    load();
  };

  return (
    <Stack spacing={2}>
      {asking}
      <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1 }}>
        <Button
          size="small"
          variant="outlined"
          startIcon={<AddRounded />}
          onClick={() => setEdit({ file: "", text: "", isNew: true })}
        >
          Write a note
        </Button>
        <Button size="small" variant="outlined" startIcon={<UploadFileOutlined />} onClick={() => upload.current?.click()}>
          Add files
        </Button>
        <input ref={upload} type="file" hidden multiple accept={KINDS.join(",")} onChange={(e) => addFiles(e.target.files)} />
      </Stack>

      {notes === null ? null : notes.length ? (
        <List dense disablePadding sx={{ border: 1, borderColor: "divider", borderRadius: 2 }}>
          {notes.map((n) => (
            <ListItemButton key={n.file} onClick={() => open(n.file)} sx={{ borderRadius: 2 }}>
              <ListItemIcon sx={{ minWidth: 36 }}>
                <DescriptionOutlined fontSize="small" />
              </ListItemIcon>
              <ListItemText
                primary={n.file}
                secondary={n.start}
                slotProps={{ secondary: { noWrap: true, dir: "auto" }, primary: { dir: "auto" } }}
              />
              <Chip size="small" variant="outlined" label={`${n.chars.toLocaleString()} chars`} sx={{ mx: 1 }} />
              <Tooltip title="Move to the trash">
                <IconButton
                  size="small"
                  onClick={(e) => {
                    e.stopPropagation();
                    void remove(n.file);
                  }}
                >
                  <DeleteOutlineRounded fontSize="small" />
                </IconButton>
              </Tooltip>
            </ListItemButton>
          ))}
        </List>
      ) : (
        <Typography variant="body2" color="text.secondary">
          No notes yet. Notes are plain text files in data/agents/{agent}.knowledge/: you can also put files there yourself.
        </Typography>
      )}

      {!!notes?.length && (
        <Box>
          <TextField
            fullWidth
            size="small"
            label="What would it find?"
            placeholder="Type a question: the closest parts of its notes show as you type"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            slotProps={{
              htmlInput: { dir: "auto" },
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          {hits && (
            <Stack spacing={1} sx={{ mt: 1.5 }}>
              {hits.length === 0 && (
                <Typography variant="body2" color="text.secondary">
                  Nothing in its notes about that.
                </Typography>
              )}
              {hits.map((h, i) => (
                <Box key={i} sx={{ p: 1.25, borderRadius: 1.5, bgcolor: "action.hover" }}>
                  <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 0.5 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700 }}>
                      {h.file}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      match {h.score.toFixed(1)}
                    </Typography>
                  </Stack>
                  <Typography variant="body2" dir="auto" sx={{ whiteSpace: "pre-wrap" }}>
                    <Marked text={h.text.length > 500 ? `${h.text.slice(0, 500)}…` : h.text} question={question} />
                  </Typography>
                </Box>
              ))}
            </Stack>
          )}
        </Box>
      )}

      <Dialog open={!!edit} onClose={() => setEdit(null)} fullWidth maxWidth="md">
        <DialogTitle>{edit?.isNew ? "New note" : edit?.file}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {edit?.isNew && (
              <TextField
                autoFocus
                size="small"
                label="Name"
                placeholder="prices, faq, how we answer…"
                value={edit.file}
                helperText={edit.file.trim() ? `Saved as ${fileName(edit.file)}` : " "}
                onChange={(e) => setEdit({ ...edit, file: e.target.value })}
                slotProps={{ htmlInput: { dir: "auto" } }}
              />
            )}
            <TextField
              multiline
              minRows={12}
              maxRows={24}
              label="What it should know"
              placeholder={"Facts, prices, steps, examples of good answers…\n\nShort paragraphs are found best."}
              value={edit?.text ?? ""}
              onChange={(e) => edit && setEdit({ ...edit, text: e.target.value })}
              slotProps={{ htmlInput: { dir: "auto", style: { fontFamily: "'JetBrains Mono', monospace", fontSize: 13 } } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEdit(null)}>Cancel</Button>
          <Button variant="contained" disableElevation onClick={save} disabled={!edit?.text.trim()}>
            Save note
          </Button>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
