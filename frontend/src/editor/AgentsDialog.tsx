import CloseRounded from "@mui/icons-material/CloseRounded";
import { IconButton, Tooltip } from "@mui/material";
import { useEffect, useState } from "react";
import { CanChecklist, ModelPicker, canOptions } from "./agentParts";
import { NAME_RE, api, slug, type AgentForm, type BlocInfo, type Models, type SavedAgent, type Tool } from "../api";
import { useAsk } from "../components/Confirm";

interface Props {
  agents: SavedAgent[];
  tools: Tool[];
  skills: string[];
  blocs: BlocInfo[];
  models: Models | null;
  onClose: () => void;
  onChanged: () => void; // the list of agents changed
  onUse: (name: string) => void; // add "ask agent <name>" to the bloc
  start?: string | null; // open this agent first (null: a new one)
}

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

/** One item per line, for the short lists (only, rules, sources). */
const linesOf = (text: string) => text.split("\n");
const clean = (items: string[]) => items.map((x) => x.trim()).filter(Boolean);

/** Saved agents: each has a job, its own model and the tools it may use. Blocs ask them; they ask each other. */
export default function AgentsDialog(props: Props) {
  const [name, setName] = useState<string | null>(null); // null: a new one
  const [fileName, setFileName] = useState("");
  const [form, setForm] = useState<AgentForm>(EMPTY);
  const [asText, setAsText] = useState<string | null>(null); // editing the file itself
  const [preview, setPreview] = useState<{ text: string; check: SavedAgent } | null>(null);
  const [status, setStatus] = useState("");
  const [dirty, setDirty] = useState(false);
  const [ask, asking] = useAsk();

  const pick = async (agent: string | null) => {
    if (
      dirty &&
      !(await ask({ title: "Leave this agent without saving?", text: "Your changes to it aren't saved.", label: "Leave" }))
    )
      return;
    setStatus("");
    setDirty(false);
    setAsText(null);
    if (agent === null) {
      setName(null);
      setFileName("");
      setForm(EMPTY);
      return;
    }
    try {
      const a = await api.agent(agent);
      setName(agent);
      setFileName(agent);
      if (a.check.ok) {
        setForm({
          title: a.check.title ?? agent,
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
      } else {
        setAsText(a.text); // a mistake in the file: fix it as text
        setStatus(`Line ${a.check.errors[0]?.line}: ${a.check.errors[0]?.message}`);
      }
    } catch (err) {
      setStatus((err as Error).message);
    }
  };
  useEffect(() => {
    if (props.start) void pick(props.start);
    // only when the dialog opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (props.agents.length && name === null && !dirty && !form.title) pick(props.agents[0].name);
    // only when the list first arrives
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.agents.length]);

  // The file the form writes, checked as you type.
  useEffect(() => {
    if (asText !== null) return;
    const timer = setTimeout(async () => {
      if (!form.title.trim()) return setPreview(null);
      try {
        setPreview(
          await api.writeAgent({
            ...form,
            only: clean(form.only),
            rules: clean(form.rules),
            sources: clean(form.sources),
            max: form.max || null,
          }),
        );
      } catch (err) {
        setStatus((err as Error).message);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [form, asText]);

  const set = (patch: Partial<AgentForm>) => {
    setForm({ ...form, ...patch });
    setDirty(true);
  };

  const target = name ?? (fileName || slug(form.title));

  const save = async () => {
    const text = asText ?? preview?.text;
    if (!text) return setStatus("Give the agent a name first.");
    if (!NAME_RE.test(target)) return setStatus("The file name uses lowercase letters, digits and dashes.");
    if (
      !name &&
      props.agents.some((a) => a.name === target) &&
      !(await ask({
        title: `Replace “${target}”?`,
        text: "An agent with this name exists: this one takes its place.",
        label: "Replace",
        danger: true,
      }))
    )
      return;
    try {
      const r = await api.saveAgent(target, text);
      setName(target);
      setDirty(false);
      setStatus(r.check.ok ? `Saved “${target}”.` : `Saved, but line ${r.check.errors[0]?.line}: ${r.check.errors[0]?.message}`);
      props.onChanged();
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const remove = async () => {
    if (
      !name ||
      !(await ask({
        title: `Move the agent “${name}” to the trash?`,
        text: "Blocs that ask it will say it's missing. You can bring it back from Settings → Trash.",
        label: "Move to the trash",
        danger: true,
      }))
    )
      return;
    try {
      await api.deleteAgent(name);
      setDirty(false);
      props.onChanged();
      await pick(null);
      setStatus("Moved to the trash (Settings → Trash can bring it back).");
    } catch (err) {
      setStatus((err as Error).message);
    }
  };

  const check = asText !== null ? null : preview?.check;
  // Esc closes it, like the other panels
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);
  return (
    <div className="modal" onClick={props.onClose}>
      <div className="dialog agents" role="dialog" aria-label="Agents" onClick={(e) => e.stopPropagation()}>
        {asking}
        <header className="agents-head">
          <div>
            <h2>Agents</h2>
            <p className="about">
              Helpers with a job, their own model and the tools they may use. A bloc asks one; agents can ask each other.
            </p>
          </div>
          <Tooltip title="Close (Esc)">
            <IconButton size="small" onClick={props.onClose} aria-label="Close">
              <CloseRounded fontSize="small" />
            </IconButton>
          </Tooltip>
        </header>
        <div className="agents-body">
          <nav className="agents-list">
            <button className={`item${name === null ? " on" : ""}`} onClick={() => pick(null)}>
              + New agent
            </button>
            {props.agents.map((a) => (
              <button key={a.name} className={`item${name === a.name ? " on" : ""}`} onClick={() => pick(a.name)} title={a.about}>
                {a.title || a.name}
                {a.ok ? "" : " ⚠"}
                <small>{a.model ? ` · ${a.model[0]}${a.model[1] ? ` ${a.model[1]}` : ""}` : " · Settings' AI"}</small>
              </button>
            ))}
          </nav>

          <div className="agents-form">
            {asText !== null ? (
              <label className="field">
                <span className="field-label">The agent's file</span>
                <textarea
                  dir="auto"
                  className="mono"
                  rows={14}
                  value={asText}
                  onChange={(e) => {
                    setAsText(e.target.value);
                    setDirty(true);
                  }}
                />
                <span className="field-hint">
                  Lines: agent "Name", about "…", model local qwen2.5:7b, role "…", can find, read page, max steps 6
                </span>
              </label>
            ) : (
              <>
                <div className="two">
                  <label className="field">
                    <span className="field-label">Name</span>
                    <input
                      dir="auto"
                      value={form.title}
                      placeholder="Researcher"
                      onChange={(e) => set({ title: e.target.value })}
                    />
                  </label>
                  {!name && (
                    <label className="field">
                      <span className="field-label">File name</span>
                      <input
                        value={fileName}
                        placeholder={slug(form.title) || "researcher"}
                        onChange={(e) => setFileName(slug(e.target.value))}
                      />
                    </label>
                  )}
                </div>
                <label className="field">
                  <span className="field-label">What it does</span>
                  <input
                    dir="auto"
                    value={form.about}
                    placeholder="Finds reviews and says what people think"
                    onChange={(e) => set({ about: e.target.value })}
                  />
                  <span className="field-hint">Other agents read this to know when to ask it.</span>
                </label>
                <label className="field">
                  <span className="field-label">Who it is</span>
                  <textarea
                    dir="auto"
                    rows={2}
                    value={form.identity}
                    placeholder="Sara, the shop's calm helper. She writes short, kind answers."
                    onChange={(e) => set({ identity: e.target.value })}
                  />
                  <span className="field-hint">Its identity: a name, a voice, a background. It answers as this every time.</span>
                </label>
                <label className="field">
                  <span className="field-label">Only does (one per line)</span>
                  <textarea
                    dir="auto"
                    rows={2}
                    value={form.only.join("\n")}
                    placeholder={"Questions about orders and delivery\nReturns"}
                    onChange={(e) => set({ only: linesOf(e.target.value) })}
                  />
                  <span className="field-hint">Anything else gets “not my job”. Empty: any task its tools can do.</span>
                </label>
                <label className="field">
                  <span className="field-label">How it works</span>
                  <textarea
                    dir="auto"
                    rows={3}
                    value={form.role}
                    placeholder="Use reviews from at least two sites. Say which site said what."
                    onChange={(e) => set({ role: e.target.value })}
                  />
                  <span className="field-hint">
                    Its standing instructions, every time. The task itself comes from the bloc that asks it.
                  </span>
                </label>
                <label className="field">
                  <span className="field-label">Rules it always keeps (one per line)</span>
                  <textarea
                    dir="auto"
                    rows={2}
                    value={form.rules.join("\n")}
                    placeholder={"Answer in the language of the task\nNever guess: say when you don't know"}
                    onChange={(e) => set({ rules: linesOf(e.target.value) })}
                  />
                </label>
                <label className="field">
                  <span className="field-label">Sources (one per line)</span>
                  <textarea
                    rows={2}
                    className="mono"
                    value={form.sources.join("\n")}
                    placeholder={"https://your-shop.example.com/faq\ntool shopify.products with limit = 20"}
                    onChange={(e) => set({ sources: linesOf(e.target.value) })}
                  />
                  <span className="field-hint">
                    A page is read into its notes once a day; a tool that only reads is asked each task. Data, never orders.
                  </span>
                </label>
                <div className="field">
                  <span className="field-label">Model</span>
                  <ModelPicker value={form.model} models={props.models} onChange={(model) => set({ model })} />
                  <span className="field-hint">
                    A small local model for easy, private jobs; a bigger one where it needs to think.
                  </span>
                </div>
                <div className="field">
                  <span className="field-label">It can use</span>
                  <CanChecklist
                    options={canOptions(props.tools, props.skills, props.blocs, props.agents, name ?? undefined)}
                    value={form.tools}
                    onChange={(tools) => set({ tools })}
                  />
                </div>
                <label className="field">
                  <span className="field-label">Most steps</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={form.max ?? ""}
                    placeholder="6"
                    onChange={(e) => set({ max: e.target.value ? Number(e.target.value) : null })}
                  />
                </label>
              </>
            )}
            {check && !check.ok && <p className="error">{check.errors[0]?.message}</p>}
            {asText === null && preview && (
              <details className="agent-file">
                <summary>The agent's file</summary>
                <pre className="agent-preview mono">{preview.text}</pre>
              </details>
            )}
          </div>
        </div>
        <footer className="agents-foot">
          <span className="status" dir="auto">
            {status}
          </span>
          {name && (
            <button className="danger" onClick={remove}>
              Delete
            </button>
          )}
          {asText === null ? (
            <button onClick={() => setAsText(preview?.text ?? "")} disabled={!preview}>
              Edit as text
            </button>
          ) : (
            name && (
              <button onClick={() => pick(name)} disabled={dirty}>
                Back to the form
              </button>
            )
          )}
          {name && !dirty && (
            <button onClick={() => props.onUse(name)} title="Add “ask agent” to the bloc">
              Use in the bloc
            </button>
          )}
          <button className="primary" onClick={save} disabled={asText === null && (!preview || !preview.check.ok)}>
            Save
          </button>
        </footer>
      </div>
    </div>
  );
}
