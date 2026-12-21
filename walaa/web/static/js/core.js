// Walaa dashboard. Everything comes from the local server. Text from recordings,
// skills and web pages is always inserted as text, never as HTML.

const $ = (id) => document.getElementById(id);

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === "class") node.className = v;
    else if (k.startsWith("on")) node.addEventListener(k.slice(2), v);
    else if (v === true) node.setAttribute(k, "");
    else node.setAttribute(k, v);
  }
  return add(node, ...children);
}

// Append children like el() does: nested lists are flattened, null and false skipped.
function add(node, ...children) {
  for (const c of children.flat(Infinity)) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

// Replace a node's children; like add(), null and false are left out.
function fill(node, ...children) {
  node.replaceChildren();
  return add(node, ...children);
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const d = data && data.detail;
    throw new Error(Array.isArray(d) ? d.map((x) => x.msg).join("; ") : d || `Error ${res.status}`);
  }
  return data;
}

let toastTimer;
function toast(text, bad = false) {
  const t = $("toast");
  t.textContent = text;
  t.className = bad ? "toast bad" : "toast";
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 5000);
}

const safeUrl = (u) => (/^https?:\/\//i.test(u || "") ? u : null);
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

// ------------------------------------------------------------------ time

function when(iso) {
  if (!iso) return "";
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (Math.abs(s) < 60) return s >= 0 ? "just now" : "in a moment";
  const a = Math.abs(s);
  const txt =
    a < 3600
      ? plural(Math.round(a / 60), "min")
      : a < 86400
        ? plural(Math.round(a / 3600), "hour")
        : plural(Math.round(a / 86400), "day");
  return s >= 0 ? `${txt} ago` : `in ${txt}`;
}
const hhmm = (iso) => (iso ? new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "");
function nextText(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  const today = new Date();
  const tomorrow = new Date(Date.now() + 86400000);
  const time = hhmm(iso);
  if (d.toDateString() === today.toDateString()) return `Today ${time}`;
  if (d.toDateString() === tomorrow.toDateString()) return `Tomorrow ${time}`;
  return `${d.toLocaleDateString([], { weekday: "long" })} ${time}`;
}
function duration(minutes) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone || "local";
const tzCity = TZ.split("/").pop().replace(/_/g, " ");

const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];
function cronText(cron) {
  const [m, h, dom, mon, dow] = (cron || "").split(/\s+/);
  if (!/^\d+$/.test(m || "") || !/^\d+$/.test(h || "") || mon !== "*") return cron;
  const at = `${h.padStart(2, "0")}:${m.padStart(2, "0")}`;
  if (dom === "*" && dow === "*") return `every day ${at}`;
  if (dom === "*" && dow === "1-5") return `weekdays ${at}`;
  if (dom === "*" && /^[0-7]$/.test(dow)) return `${DAYS[+dow]} ${at}`;
  if (/^\d+$/.test(dom) && dow === "*") return `day ${dom} of each month ${at}`;
  return cron;
}

const RUN_STATUS = {
  done: ["Done", "green"],
  waiting: ["Waited for you", "amber"],
  stopped: ["Stopped", ""],
  failed: ["Failed", "red"],
};
const runChip = (s) => el("span", { class: `chip ${(RUN_STATUS[s] || ["", ""])[1]}` }, (RUN_STATUS[s] || [s || "?"])[0]);
function sourceText(src) {
  if (!src || src === "cli") return "Terminal";
  const fixed = { dashboard: "Dashboard", telegram: "Telegram", "claude-desktop": "Claude Desktop" };
  if (fixed[src]) return fixed[src];
  if (src.startsWith("schedule:")) return "Schedule";
  if (src.startsWith("bloc:")) return `Bloc ${src.slice(5)}`;
  return src;
}

// ------------------------------------------------------------------ state

const S = {
  skills: [],
  recordings: [],
  schedules: [],
  runs: [],
  overview: null,
  insights: [],
  pending: [],
  active: null,
  watch: null,
  finds: [],
  blocs: [],
  aiReady: false,
  canSearch: false,
  aiName: "the AI",
  healthy: true,
  settings: null,
  offline: 0,
  selected: new Set(),
  confirmDelete: null,
  teach: { messages: [], plan: null, showing: false },
  watchHiddenFor: null,
  findBusy: false,
  findResult: null,
};

const skillByName = (n) => S.skills.find((s) => s.name === n);
const schedulesOf = (n) => S.schedules.filter((s) => s.skill === n && s.enabled !== false);
const lastRunOf = (n) => S.runs.find((r) => r.skill === n);
function skillStatus(s) {
  if (schedulesOf(s.name).length) return ["On", "on"];
  if ((s.learnedFrom || 0) < 2) return ["Learning", "learning"];
  return ["Off", ""];
}

// ------------------------------------------------------------------ router

const VIEWS = {};
let current = { name: "home", arg: null };

function route() {
  const [name, ...rest] = (location.hash.slice(1) || "home").split("/");
  current = { name: VIEWS[name] ? name : "home", arg: rest.length ? decodeURIComponent(rest.join("/")) : null };
  document
    .querySelectorAll(".nav a")
    .forEach((a) =>
      a.classList.toggle("active", a.dataset.view === current.name || (a.dataset.view === "skills" && current.name === "skill")),
    );
  render(true);
  $("view").focus({ preventScroll: true });
  window.scrollTo(0, 0);
}

function render(force = false) {
  const v = VIEWS[current.name];
  if (!force && !v.live) {
    if (v.refresh) v.refresh();
    return;
  }
  // Don't redraw a live page under someone typing in it; the next poll will.
  const a = document.activeElement;
  if (!force && a && a.matches("input, textarea, select") && $("view").contains(a)) return;
  fill($("view"), v.render(current.arg)); // fill() skips null and false, so a view can leave parts out
}

window.addEventListener("hashchange", route);

// ------------------------------------------------------------------ shared pieces

function needsCard(a, big = true) {
  return el(
    "div",
    { class: "needs-card" },
    el(
      "div",
      { class: "card-head" },
      el(
        "span",
        { class: "chip dark mono" },
        a.total ? `${a.skill} · step ${a.step} of ${a.total}` : `${a.skill} · line ${a.step}`,
      ),
      el("span", { class: "muted small" }, `asked ${when(a.createdAt)} · gives up ${when(a.expiresAt)}`),
    ),
    el("div", { class: "what" }, a.description.replace(/[.]$/, ""), "?"),
    a.reason ? el("p", { class: "small" }, `Why I'm asking: ${a.reason}`) : null,
    Object.keys(a.values || {}).length
      ? el(
          "div",
          { class: "values" },
          Object.entries(a.values).map(([k, v]) => el("span", { class: "chip" }, `${k}: ${v}`)),
        )
      : null,
    el(
      "div",
      { class: "row" },
      el("button", { class: "primary", onclick: () => decide(a.id, "approve") }, "Approve"),
      el("button", { onclick: () => decide(a.id, "skip") }, big ? "Skip this step" : "Skip"),
      el("button", { class: "ink", onclick: () => decide(a.id, "stop") }, "Stop the run"),
      a.skill.startsWith("bloc: ")
        ? el("a", { class: "btn ghost", href: "#blocs" }, "Open blocs")
        : el("a", { class: "btn ghost", href: `#skill/${encodeURIComponent(a.skill)}` }, "Review skill"),
    ),
  );
}

async function decide(id, decision) {
  try {
    await api(`/approvals/${id}`, { method: "POST", body: { decision } });
    toast(decision === "approve" ? "Going ahead." : decision === "skip" ? "Skipping that step." : "Stopping the run.");
  } catch (err) {
    toast(err.message, true);
  }
  pollLive();
}

function openDialog(...children) {
  fill($("dialogBody"), children);
  $("dialog").showModal();
}
const closeDialog = () => $("dialog").close();

function confirmDialog(title, text, yes, onYes) {
  const go = el("button", { class: "danger" }, yes);
  go.addEventListener("click", async () => {
    go.disabled = true;
    closeDialog();
    await onYes();
  });
  openDialog(
    el("h2", {}, title),
    el("p", {}, text),
    el("div", { class: "row" }, go, el("button", { onclick: closeDialog }, "Cancel")),
  );
}

function connectAiNote(what, desktopToo = false) {
  return el(
    "p",
    { class: "muted small" },
    el("a", { href: "#settings" }, "Connect an AI in Settings"),
    ` ${what}.`,
    desktopToo ? " Or ask Claude Desktop with the Walaa connector: it saves what it finds here." : null,
  );
}

// Skill variables only: a form's own controls are named "_something".
const readValues = (form) =>
  Object.fromEntries(
    [...form.querySelectorAll("input[name]")].filter((i) => !i.name.startsWith("_")).map((i) => [i.name, i.value]),
  );

function variableInputs(skill) {
  return Object.entries(skill.variables || {}).map(([k, v]) =>
    el("label", {}, v.label || k, el("input", { name: k, value: v.default ?? "" })),
  );
}

function openRun(skill) {
  const form = el(
    "form",
    { class: "form" },
    ...variableInputs(skill),
    el(
      "label",
      { class: "check" },
      el("input", { type: "checkbox", name: "_show", checked: true }),
      "Show the browser while it works",
    ),
    el(
      "label",
      { class: "check" },
      el("input", { type: "checkbox", name: "_each" }),
      "Ask me before each step (go through it with Walaa, step by step)",
    ),
    el(
      "p",
      { class: "muted small" },
      skill.asks ? `It will stop and ask you here before ${plural(skill.asks, "step")}.` : "No step in this skill needs your OK.",
    ),
    (skill.hosts || []).length
      ? el(
          "p",
          { class: "muted small" },
          "Does the site need you signed in? ",
          el(
            "button",
            { type: "button", class: "link", onclick: () => signIn(`https://${skill.hosts[0]}/`) },
            `Sign in to ${skill.hosts[0]} first`,
          ),
          " (in Walaa's browser; you type the password yourself, once).",
        )
      : null,
    el("button", { class: "primary", type: "submit" }, "Start the test run"),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      await api("/runs", {
        method: "POST",
        body: { skill: skill.name, values: readValues(form), show: form._show.checked, ask_each: form._each.checked },
      });
      closeDialog();
      toast(`Running “${skill.task}”.`);
      setTimeout(pollLive, 400);
    } catch (err) {
      toast(err.message, true);
    }
  });
  openDialog(el("h2", {}, `Test run: ${skill.task}`), form);
}

// Open Walaa's own browser on a site so the person signs in there, once. Walaa never sees the password.
async function signIn(url) {
  try {
    await api("/signin", { method: "POST", body: { url } });
    toast("Walaa's browser is opening: sign in, then close its window.");
  } catch (err) {
    toast(err.message, true);
  }
}

// Go on with a run that stopped, from the step where it stopped.
async function resumeRun(run, after) {
  try {
    const r = await api(`/runs/${encodeURIComponent(run.id)}/resume`, { method: "POST", body: { show: true } });
    toast(`Going on from step ${r.from}: ${r.description}`);
    setTimeout(pollLive, 400);
    if (after) after();
  } catch (err) {
    toast(err.message, true);
  }
}

function emptyState(title, text, href, label) {
  return el(
    "div",
    { class: "card empty-state" },
    el("span", { class: "orb", style: "width:44px;height:44px" }),
    el("h2", {}, title),
    el("p", { class: "muted" }, text),
    href ? el("a", { class: "btn primary", href }, label) : null,
  );
}

// Browser and network errors, said the way a person would.
const FRIENDLY_ERRORS = [
  [/Target page, context or browser has been closed/i, "The browser window was closed during the run."],
  [/net::ERR_INTERNET_DISCONNECTED|net::ERR_NAME_NOT_RESOLVED/i, "No internet connection, or the site's address didn't work."],
  [/Timeout \d+ms exceeded/i, "The page took too long to respond."],
  [/net::ERR_CONNECTION_REFUSED/i, "The site refused the connection (is it running?)."],
];
function friendlyError(text) {
  const t = String(text || "");
  const hit = FRIENDLY_ERRORS.find(([re]) => re.test(t));
  return hit ? hit[1] : t.split("\n")[0].slice(0, 200);
}
