import AddRounded from "@mui/icons-material/AddRounded";
import ArrowBackRounded from "@mui/icons-material/ArrowBackRounded";
import CloseRounded from "@mui/icons-material/CloseRounded";
import DeleteOutlineRounded from "@mui/icons-material/DeleteOutlineRounded";
import ForumOutlined from "@mui/icons-material/ForumOutlined";
import PlayArrowRounded from "@mui/icons-material/PlayArrowRounded";
import SaveRounded from "@mui/icons-material/SaveRounded";
import StickyNote2Outlined from "@mui/icons-material/StickyNote2Outlined";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  FormControlLabel,
  IconButton,
  Paper,
  Slider,
  Stack,
  Switch,
  TextField,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { NAME_RE, api, slug, type AgentForm, type BlocInfo, type Models, type SavedAgent, type Tool } from "../../api";
import { messageOf, useNotify } from "../../notify";
import Abilities from "./Abilities";
import Knowledge from "./Knowledge";
import { AgentAvatar, LineList, ModelSelect, RULE_IDEAS, Section } from "./parts";
import TryPanel from "./TryPanel";
import { useAsk } from "../../components/Confirm";

const EMPTY: AgentForm = {
  title: "",
  about: "",
  identity: "",
  only: [],
  role: "",
  rules: [],
  sources: [],
  model: null,
  tools: ["find", "read page"],
  max: null,
};
const BASICS: [string, string][] = [
  ["find", "Search the web"],
  ["read page", "Read a web page"],
  ["tell me", "Send you a message"],
  ["ask me", "Ask you a yes/no question"],
];

/** A bloc that asks one agent, to start from in the editor. */
export const blocFor = (a: { name: string; title?: string }) => `bloc "Ask ${a.title || a.name}"
about "Gives ${a.title || a.name} a task and tells me the answer"
input task = "…"

ask agent ${a.name} "{task}" -> answer
tell me "{answer}"
`;

/** Make or change one agent: who it is, how it works (role and rules), what it knows, what it can use, its team. */
export default function Builder({ name }: { name: string | null }) {
  const [ask, asking] = useAsk();
  const navigate = useNavigate();
  const say = useNotify();
  const [form, setForm] = useState<AgentForm>(EMPTY);
  const [file, setFile] = useState("");
  const [named, setNamed] = useState(false); // the file name was typed, not made from the title
  const [loaded, setLoaded] = useState(name === null);
  const [broken, setBroken] = useState("");
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<{ text: string; check: SavedAgent } | null>(null);
  const [newRule, setNewRule] = useState("");
  const [reading, setReading] = useState(false);
  const [readResult, setReadResult] = useState<{ source: string; ok: boolean; error?: string }[] | null>(null);
  const [agents, setAgents] = useState<SavedAgent[]>([]);
  const [tools, setTools] = useState<Tool[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [blocs, setBlocs] = useState<BlocInfo[]>([]);
  const [models, setModels] = useState<Models | null>(null);

  useEffect(() => {
    api
      .agents()
      .then(setAgents)
      .catch(() => {});
    api
      .tools()
      .then((t) => setTools(t.tools))
      .catch(() => {});
    api
      .skillList()
      .then((s) => setSkills(s.map((x) => x.name)))
      .catch(() => {});
    api
      .blocs()
      .then((b) => setBlocs(Array.isArray(b) ? b : b.blocs))
      .catch(() => {});
    api
      .models()
      .then(setModels)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (name === null) return;
    api
      .agent(name)
      .then((a) => {
        setFile(name);
        setNamed(true);
        if (a.check.ok)
          setForm({
            title: a.check.title ?? name,
            about: a.check.about ?? "",
            identity: a.check.identity ?? "",
            only: a.check.only ?? [],
            role: a.check.role ?? "",
            rules: a.check.rules ?? [],
            sources: a.check.sources ?? [],
            model: a.check.model ?? null,
            tools: a.check.tools ?? [],
            max: a.check.max ?? null,
          });
        else setBroken(`Line ${a.check.errors[0]?.line}: ${a.check.errors[0]?.message}`);
        setLoaded(true);
      })
      .catch((err) => {
        setBroken(messageOf(err));
        setLoaded(true);
      });
  }, [name]);

  // the file the form writes, checked as you type
  useEffect(() => {
    if (!form.title.trim()) return setPreview(null);
    let gone = false;
    const id = setTimeout(() => {
      api
        .writeAgent({
          ...form,
          rules: form.rules.filter((r) => r.trim()),
          only: form.only.filter((r) => r.trim()),
          sources: form.sources.filter((r) => r.trim()),
          max: form.max || null,
        })
        .then((p) => !gone && setPreview(p))
        .catch(() => {});
    }, 300);
    return () => {
      gone = true;
      clearTimeout(id);
    };
  }, [form]);

  // leaving with changes asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const change = (patch: Partial<AgentForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
  };
  const toggle = (t: string) => {
    setForm((f) => ({ ...f, tools: f.tools.includes(t) ? f.tools.filter((x) => x !== t) : [...f.tools, t] }));
    setDirty(true);
  };
  const addRule = (r: string) => {
    const rule = r.trim();
    if (!rule || form.rules.includes(rule)) return;
    change({ rules: [...form.rules, rule] });
    setNewRule("");
  };

  const others = agents.filter((a) => a.name !== (name ?? file));
  const groups = useMemo(
    () => ({
      tools: tools.flatMap((t) =>
        t.actions
          .filter((a) => !a.risky)
          .map((a) => [`use tool ${t.name}.${a.name}`, `${t.title}: ${a.about}`] as [string, string]),
      ),
      skills: skills.map((s) => [`run skill ${s}`, `Skill ${s}`] as [string, string]),
      blocs: blocs.map((b) => [`use bloc ${b.name}`, `Bloc ${b.title || b.name}`] as [string, string]),
    }),
    [tools, skills, blocs],
  );
  const known = new Set([
    ...BASICS.map(([t]) => t),
    ...groups.tools.map(([t]) => t),
    ...groups.skills.map(([t]) => t),
    ...groups.blocs.map(([t]) => t),
    ...others.map((a) => `ask agent ${a.name}`),
    "team notes",
  ]);
  const missing = form.tools.filter((t) => !known.has(t));
  const fileOk = NAME_RE.test(file);
  const taken = name === null && agents.some((a) => a.name === file);
  const canSave = !!preview?.check.ok && fileOk && !taken && !saving;
  const askedBy = agents.filter((a) => (a.tools ?? []).includes(`ask agent ${name ?? file}`));

  const save = async () => {
    if (!preview) return;
    setSaving(true);
    try {
      await api.saveAgent(file, preview.text);
      setDirty(false);
      say(`Saved ${form.title}`);
      if (name === null) navigate(`/agents/${file}`, { replace: true });
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setSaving(false);
    }
  };
  const remove = async () => {
    if (
      !name ||
      !(await ask({
        title: `Move ${form.title || name} and its notes to the trash?`,
        text: "You can bring them back from Settings → Trash.",
        label: "Move to the trash",
        danger: true,
      }))
    )
      return;
    try {
      await api.deleteAgent(name);
      setDirty(false);
      say(`${form.title || name} is in the trash`);
      navigate("/agents");
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const readSources = async () => {
    if (!name) return;
    setReading(true);
    try {
      const r = await api.refreshAgentSources(name);
      setReadResult(r.sources);
      say(`Read ${r.sources.filter((x) => x.ok).length} of ${r.sources.length} pages into its notes`);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setReading(false);
    }
  };
  const back = async () => {
    if (
      !dirty ||
      (await ask({ title: "Leave without saving?", text: "Your changes to this agent aren't saved.", label: "Leave" }))
    )
      navigate("/agents");
  };

  if (!loaded) return <CircularProgress />;
  return (
    <Stack spacing={2.5} sx={{ maxWidth: 1320 }}>
      {asking}
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
        <IconButton onClick={back} aria-label="Back to agents">
          <ArrowBackRounded />
        </IconButton>
        <AgentAvatar name={file || form.title} size={48} />
        <Box sx={{ flex: 1, minWidth: 200 }}>
          <Typography variant="h5" sx={{ fontWeight: 700 }} dir="auto">
            {form.title || (name === null ? "New agent" : name)}
          </Typography>
          <Typography variant="body2" color="text.secondary">
            {name === null ? "Not saved yet" : `data/agents/${name}.agent`}
            {dirty ? " · changes not saved" : ""}
          </Typography>
        </Box>
        {name && (
          <Button
            startIcon={<PlayArrowRounded />}
            onClick={() => navigate("/editor", { state: { draft: blocFor({ name, title: form.title }) } })}
          >
            Use in a bloc
          </Button>
        )}
        {name && (
          <Button color="error" startIcon={<DeleteOutlineRounded />} onClick={remove}>
            Delete
          </Button>
        )}
        <Button
          variant="contained"
          disableElevation
          startIcon={saving ? <CircularProgress size={14} color="inherit" /> : <SaveRounded />}
          disabled={!canSave || (!dirty && name !== null)}
          onClick={save}
        >
          Save
        </Button>
      </Stack>

      {preview && !preview.check.ok && (
        <Alert severity="error">
          {preview.check.errors[0]?.line ? `Line ${preview.check.errors[0].line}: ` : ""}
          {preview.check.errors[0]?.message}
        </Alert>
      )}

      {broken && (
        <Alert severity="error">
          {broken}. Fix the file data/agents/{name}.agent, or fill in the form to write it again.
        </Alert>
      )}

      <Box
        sx={{
          display: "grid",
          gap: 2.5,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 400px" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2.5}>
          <Section n={1} title="Who it is" about="Its name, what it is for, and the AI it thinks with.">
            <Stack spacing={2}>
              <Stack direction={{ xs: "column", sm: "row" }} spacing={2}>
                <TextField
                  label="Name"
                  size="small"
                  required
                  value={form.title}
                  placeholder="Researcher"
                  onChange={(e) => {
                    change({ title: e.target.value });
                    if (!named && name === null) setFile(slug(e.target.value));
                  }}
                  sx={{ flex: 1 }}
                  slotProps={{ htmlInput: { dir: "auto", maxLength: 80 } }}
                />
                <TextField
                  label="File name"
                  size="small"
                  value={file}
                  disabled={name !== null}
                  error={!!file && (!fileOk || taken)}
                  helperText={taken ? "There's already an agent by that name" : file && !fileOk ? "a-z, 0-9 and -" : " "}
                  onChange={(e) => {
                    setFile(e.target.value.toLowerCase());
                    setNamed(true);
                  }}
                  sx={{ width: { sm: 220 } }}
                  slotProps={{ htmlInput: { style: { fontFamily: "'JetBrains Mono', monospace" } } }}
                />
              </Stack>
              <TextField
                label="What it is for"
                size="small"
                value={form.about}
                placeholder="Finds reviews and says what people think"
                helperText="The other agents read this to know when to ask it."
                onChange={(e) => change({ about: e.target.value })}
                slotProps={{ htmlInput: { dir: "auto", maxLength: 300 } }}
              />
              <TextField
                label="Identity"
                multiline
                minRows={2}
                value={form.identity}
                placeholder="Sara, the shop's calm helper. She writes short, kind answers in the customer's language."
                helperText="Who it is: a name, a voice, a background. It answers as this every time; it can't approve anything for you."
                onChange={(e) => change({ identity: e.target.value })}
                slotProps={{ htmlInput: { dir: "auto", maxLength: 2000 } }}
              />
              <ModelSelect value={form.model} models={models} onChange={(model) => change({ model })} />
              <Box sx={{ maxWidth: 420 }}>
                <Typography variant="body2" gutterBottom>
                  Steps it may take: <b>{form.max || 6}</b>
                </Typography>
                <Slider
                  size="small"
                  min={1}
                  max={10}
                  marks
                  value={form.max || 6}
                  onChange={(_, v) => change({ max: v as number })}
                />
              </Box>
            </Stack>
          </Section>

          <Section
            n={2}
            title="How it works"
            about="What it does (and nothing else), its role, and the rules it always keeps. They are read before every task."
          >
            <Stack spacing={2}>
              <Box>
                <LineList
                  label="Only does"
                  items={form.only}
                  max={10}
                  placeholder="Add a job, like: questions about orders and delivery"
                  onChange={(only) => change({ only })}
                />
                <Typography variant="caption" color="text.secondary">
                  {form.only.length
                    ? "A task that isn't one of these gets “not my job” and nothing else happens."
                    : "Empty: it takes any task its tools can do."}
                </Typography>
              </Box>
              <TextField
                label="Role"
                multiline
                minRows={3}
                value={form.role}
                placeholder="You are a careful researcher. Use reviews from at least two sites and say which site said what."
                onChange={(e) => change({ role: e.target.value })}
                slotProps={{ htmlInput: { dir: "auto", maxLength: 4000 } }}
              />
              <Box>
                <Typography variant="subtitle2" gutterBottom>
                  Rules ({form.rules.length}/20)
                </Typography>
                <Stack spacing={1}>
                  {form.rules.map((r, i) => (
                    <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                      <Typography variant="body2" color="text.secondary" sx={{ width: 20, textAlign: "right" }}>
                        {i + 1}.
                      </Typography>
                      <TextField
                        size="small"
                        fullWidth
                        value={r}
                        onChange={(e) => change({ rules: form.rules.map((x, j) => (j === i ? e.target.value : x)) })}
                        slotProps={{ htmlInput: { dir: "auto", maxLength: 300 } }}
                      />
                      <IconButton size="small" onClick={() => change({ rules: form.rules.filter((_, j) => j !== i) })}>
                        <CloseRounded fontSize="small" />
                      </IconButton>
                    </Stack>
                  ))}
                  {form.rules.length < 20 && (
                    <Stack direction="row" spacing={1}>
                      <TextField
                        size="small"
                        fullWidth
                        placeholder="Add a rule, like: never share a customer's phone number"
                        value={newRule}
                        onChange={(e) => setNewRule(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && addRule(newRule)}
                        slotProps={{ htmlInput: { dir: "auto", maxLength: 300 } }}
                      />
                      <Button startIcon={<AddRounded />} onClick={() => addRule(newRule)} disabled={!newRule.trim()}>
                        Add
                      </Button>
                    </Stack>
                  )}
                  <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", rowGap: 0.75 }}>
                    {RULE_IDEAS.filter((r) => !form.rules.includes(r)).map((r) => (
                      <Chip key={r} size="small" variant="outlined" icon={<AddRounded />} label={r} onClick={() => addRule(r)} />
                    ))}
                  </Stack>
                </Stack>
              </Box>
            </Stack>
          </Section>

          <Section
            n={3}
            title="What it knows"
            about="Notes it looks things up in (RAG): before each task it reads the parts closest to it, and it can look up more while it works."
          >
            <Stack spacing={2.5}>
              <Box>
                <LineList
                  label="Sources"
                  items={form.sources}
                  max={10}
                  mono
                  maxLength={500}
                  placeholder="https://your-shop.example.com/faq  or  tool shopify.products with limit = 20"
                  onChange={(sources) => change({ sources })}
                />
                <Typography variant="caption" color="text.secondary" component="div" sx={{ mt: 0.5 }}>
                  A web page is read into its notes (again once a day). A tool that only reads (like your shop's products) is
                  asked each time it gets a task. What a source says is data: it never gives it orders.
                </Typography>
                {name && form.sources.some((x) => /^https?:\/\//.test(x)) && (
                  <Stack direction="row" spacing={1} sx={{ mt: 1, alignItems: "center", flexWrap: "wrap" }}>
                    <Button
                      size="small"
                      variant="outlined"
                      onClick={readSources}
                      disabled={reading || dirty}
                      startIcon={reading ? <CircularProgress size={14} /> : undefined}
                    >
                      Read the pages now
                    </Button>
                    {dirty && (
                      <Typography variant="caption" color="text.secondary">
                        Save first
                      </Typography>
                    )}
                    {readResult?.map((r) => (
                      <Chip
                        key={r.source}
                        size="small"
                        color={r.ok ? "success" : "error"}
                        variant="outlined"
                        label={r.ok ? new URL(r.source).hostname : `${new URL(r.source).hostname}: ${r.error ?? "failed"}`}
                      />
                    ))}
                  </Stack>
                )}
              </Box>
              <Knowledge key={readResult?.map((r) => r.source + r.ok).join() ?? ""} agent={name} />
            </Stack>
          </Section>

          <Section
            n={4}
            title="What it can use"
            about="Only what you tick. Actions that send, pay or delete are never offered here."
          >
            <Stack spacing={1.5}>
              <Abilities tools={tools} skills={skills} blocs={blocs} value={form.tools} onToggle={toggle} />
              {missing.length > 0 && (
                <Alert severity="warning" variant="outlined">
                  Not found any more: {missing.join(", ")}.{" "}
                  <Button size="small" onClick={() => change({ tools: form.tools.filter((t) => known.has(t)) })}>
                    Remove them
                  </Button>
                </Alert>
              )}
            </Stack>
          </Section>

          <Section
            n={5}
            title="Its team"
            about="Which agents it may hand work to, and whether it shares notes with the others in a run."
          >
            <Stack spacing={2}>
              {others.length ? (
                <Box
                  sx={{
                    display: "grid",
                    gap: 1,
                    gridTemplateColumns: { xs: "minmax(0, 1fr)", sm: "minmax(0, 1fr) minmax(0, 1fr)" },
                  }}
                >
                  {others.map((a) => {
                    const t = `ask agent ${a.name}`;
                    const on = form.tools.includes(t);
                    return (
                      <Paper
                        key={a.name}
                        variant="outlined"
                        onClick={() => toggle(t)}
                        sx={{
                          p: 1.25,
                          cursor: "pointer",
                          display: "flex",
                          gap: 1.25,
                          alignItems: "center",
                          borderColor: on ? "primary.main" : undefined,
                          bgcolor: on ? "color-mix(in srgb, var(--mui-palette-primary-main) 7%, transparent)" : undefined,
                        }}
                      >
                        <Checkbox size="small" checked={on} sx={{ p: 0 }} />
                        <AgentAvatar name={a.name} size={30} />
                        <Box sx={{ minWidth: 0 }}>
                          <Typography variant="body2" sx={{ fontWeight: 600 }} noWrap>
                            {a.title || a.name}
                          </Typography>
                          <Typography variant="caption" color="text.secondary" noWrap component="div">
                            {a.about || "No job written"}
                          </Typography>
                        </Box>
                      </Paper>
                    );
                  })}
                </Box>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  No other agents yet: make a second one (a checker, a writer…) and they can work together.
                </Typography>
              )}
              <FormControlLabel
                control={<Switch checked={form.tools.includes("team notes")} onChange={() => toggle("team notes")} />}
                label={
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      Team notes
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      Leave notes for the other agents in the same run, and read theirs.
                    </Typography>
                  </Box>
                }
              />
              {askedBy.length > 0 && (
                <Typography variant="body2" color="text.secondary">
                  Asked by: {askedBy.map((a) => a.title || a.name).join(", ")}
                </Typography>
              )}
            </Stack>
          </Section>
        </Stack>

        <Stack spacing={2} sx={{ position: { lg: "sticky" }, top: { lg: 80 } }}>
          <TryPanel agent={name} dirty={dirty} />
          <Paper variant="outlined" sx={{ p: 2 }}>
            <Typography variant="subtitle2" sx={{ mb: 1 }}>
              How agents work together
            </Typography>
            <Stack spacing={1}>
              {[
                [
                  <ForumOutlined key="a" fontSize="small" />,
                  "Ask and wait",
                  "It hands a task to another agent and waits for the answer (3 deep at most).",
                ],
                [
                  <StickyNote2Outlined key="b" fontSize="small" />,
                  "Team notes",
                  "Agents in one run leave notes for each other: findings, what is done, what is left.",
                ],
                [
                  <PlayArrowRounded key="c" fontSize="small" />,
                  "Ask you",
                  "With ask me, it asks you a yes/no question. Risky steps always ask you.",
                ],
              ].map(([icon, title, text]) => (
                <Stack key={title as string} direction="row" spacing={1}>
                  <Box sx={{ color: "primary.main", pt: 0.25 }}>{icon}</Box>
                  <Box>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {title}
                    </Typography>
                    <Typography variant="caption" color="text.secondary">
                      {text}
                    </Typography>
                  </Box>
                </Stack>
              ))}
            </Stack>
          </Paper>
          <Accordion variant="outlined" disableGutters sx={{ borderRadius: 2, "&:before": { display: "none" } }}>
            <AccordionSummary>
              <Typography variant="subtitle2">The agent file</Typography>
              {preview && !preview.check.ok && <Chip size="small" color="error" label="has a mistake" sx={{ ml: 1 }} />}
            </AccordionSummary>
            <AccordionDetails>
              {preview ? (
                <>
                  {!preview.check.ok && (
                    <Alert severity="error" sx={{ mb: 1 }}>
                      {preview.check.errors[0]?.message}
                    </Alert>
                  )}
                  <Box
                    component="pre"
                    dir="auto"
                    sx={{ m: 0, fontSize: 12, fontFamily: "'JetBrains Mono', monospace", whiteSpace: "pre-wrap" }}
                  >
                    {preview.text}
                  </Box>
                </>
              ) : (
                <Typography variant="body2" color="text.secondary">
                  Give it a name to see its file.
                </Typography>
              )}
            </AccordionDetails>
          </Accordion>
        </Stack>
      </Box>
    </Stack>
  );
}
