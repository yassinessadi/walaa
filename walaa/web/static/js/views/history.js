// ================================================================== HISTORY
// #history shows every skill run; #history/<skill> only that skill's. Bloc runs have their own tab.

const HISTORY_PAGE = 25;

VIEWS.history = {
  live: false,
  tab: "skills",
  status: "all",
  shown: HISTORY_PAGE,
  runs: [],
  blocRuns: [],
  render(skill) {
    this.skill = skill || "";
    this.shown = HISTORY_PAGE;
    const box = el("div", { class: "stack", id: "historyBox" }, el("p", { class: "muted" }, "Loading…"));
    this.load().then(() => fill(box, historyBody(this)));
    return [
      el(
        "div",
        { class: "page-head" },
        el(
          "div",
          {},
          el("h1", {}, "History"),
          el(
            "p",
            { class: "muted" },
            "Every run, newest first. Clearing history removes only these logs, never a skill or a bloc.",
          ),
        ),
        el(
          "button",
          {
            class: "ghost danger",
            onclick: () => (this.tab === "skills" ? clearHistoryDialog(this.skill || null) : clearBlocHistoryDialog()),
          },
          "Clear history…",
        ),
      ),
      box,
    ];
  },
  async load() {
    const q = this.skill ? `&skill=${encodeURIComponent(this.skill)}` : "";
    [this.runs, this.blocRuns] = await Promise.all([
      api(`/runs?limit=200${q}`).catch(() => []),
      api("/blocs/runs?limit=100").catch(() => []),
    ]);
  },
  async reload() {
    await this.load();
    const box = $("historyBox");
    if (box) fill(box, historyBody(this));
  },
};

function historyBody(v) {
  const tabs = el(
    "div",
    { class: "seg" },
    [
      ["skills", `Skills (${v.runs.length})`],
      ["blocs", `Blocs (${v.blocRuns.length})`],
    ].map(([k, label]) =>
      el(
        "button",
        {
          type: "button",
          class: v.tab === k ? "on" : "",
          onclick: () => {
            v.tab = k;
            v.shown = HISTORY_PAGE;
            fill($("historyBox"), historyBody(v));
          },
        },
        label,
      ),
    ),
  );
  return v.tab === "skills" ? [tabs, skillRunFilters(v), skillRuns(v)] : [tabs, blocRunList(v)];
}

function skillRunFilters(v) {
  const names = [...new Set(v.runs.map((r) => r.skill))].sort();
  const pick = el(
    "select",
    {
      "aria-label": "Skill",
      onchange: (e) => {
        location.hash = e.target.value ? `#history/${encodeURIComponent(e.target.value)}` : "#history";
      },
    },
    el("option", { value: "" }, "All skills"),
    [...new Set([...names, v.skill].filter(Boolean))].map((n) => el("option", { value: n, selected: n === v.skill }, n)),
  );
  const seg = el(
    "div",
    { class: "seg" },
    ["all", "done", "failed", "stopped"].map((k) =>
      el(
        "button",
        {
          type: "button",
          class: v.status === k ? "on" : "",
          onclick: () => {
            v.status = k;
            v.shown = HISTORY_PAGE;
            fill($("historyBox"), historyBody(v));
          },
        },
        k === "all" ? "All" : (RUN_STATUS[k] || [k])[0],
      ),
    ),
  );
  return el("div", { class: "row" }, el("div", { style: "min-width:220px" }, pick), seg);
}

// What the run read (its "read" steps): a price, a status…
function runReads(r) {
  const entries = Object.entries(r.read || {});
  if (!entries.length) return null;
  return el(
    "dl",
    { class: "reads" },
    entries.flatMap(([k, v]) => [el("dt", {}, `📖 ${k}`), el("dd", {}, v || "(empty)")]),
  );
}

// Where the run ended, to see it worked.
function endShot(r) {
  const src = `/runs/shots/${encodeURIComponent(r.endShot)}`;
  return el(
    "details",
    { class: "shot" },
    el("summary", { class: "link small" }, `See where it ended${r.page && r.page.title ? `: ${r.page.title}` : ""}`),
    el("a", { href: src, target: "_blank", rel: "noopener" }, el("img", { src, alt: "The page at the end", loading: "lazy" })),
  );
}

function skillRuns(v) {
  const list = v.runs.filter((r) => v.status === "all" || r.status === v.status);
  if (!list.length)
    return el("div", { class: "card" }, el("p", { class: "empty" }, v.runs.length ? "No runs match." : "No runs yet."));
  return el(
    "div",
    { class: "card" },
    el(
      "ul",
      { class: "runs" },
      list.slice(0, v.shown).map((r) =>
        el(
          "li",
          {},
          runChip(r.status),
          el(
            "div",
            { class: "min0" },
            el("a", { class: "title", href: `#skill/${encodeURIComponent(r.skill)}` }, skillByName(r.skill)?.task || r.skill),
            el(
              "div",
              { class: "muted small" },
              `${when(r.startedAt)} · ${sourceText(r.source)} · ` +
                (r.score && r.score.total
                  ? `${r.score.done} of ${r.score.total} steps went like you showed`
                  : `${plural(r.stepsDone || 0, "step")} done`),
            ),
            r.status !== "done" && r.stoppedAt && r.stoppedAt.description
              ? el(
                  "div",
                  { class: "small" },
                  `Stopped at step ${r.stoppedAt.n}: ${r.stoppedAt.description}`,
                  r.stoppedAt.result ? el("span", { class: "muted" }, ` (${friendlyResult(r.stoppedAt.result)})`) : null,
                )
              : null,
            r.stoppedAt && r.stoppedAt.screenshot
              ? el(
                  "details",
                  { class: "shot" },
                  el("summary", { class: "link small" }, "See the page when it stopped"),
                  el(
                    "a",
                    { href: `/runs/shots/${encodeURIComponent(r.stoppedAt.screenshot)}`, target: "_blank", rel: "noopener" },
                    el("img", {
                      src: `/runs/shots/${encodeURIComponent(r.stoppedAt.screenshot)}`,
                      alt: `The page at step ${r.stoppedAt.n}`,
                      loading: "lazy",
                    }),
                  ),
                )
              : null,
            r.error ? el("div", { class: "small bad-text" }, friendlyError(r.error)) : null,
            runReads(r),
            r.status !== "done" && r.stoppedAt && r.stoppedAt.n
              ? el(
                  "button",
                  { class: "ghost small", onclick: () => resumeRun(r, () => v.reload()) },
                  `↻ Go on from step ${r.stoppedAt.n}`,
                )
              : null,
            (r.foundByAi || []).length
              ? el(
                  "div",
                  { class: "small muted" },
                  `🔎 The page had changed; the AI found ${r.foundByAi.map((f) => `step ${f.n}`).join(", ")}. `,
                  el("span", {}, r.foundByAi.map((f) => f.how).join(" · ")),
                )
              : null,
            r.status === "done" && r.endShot ? endShot(r) : null,
          ),
          el(
            "button",
            {
              class: "link",
              title: "Delete this run's log",
              "aria-label": "Delete",
              onclick: async () => {
                try {
                  await api(`/runs/${encodeURIComponent(r.id)}`, { method: "DELETE" });
                  await v.reload();
                  pollSlow();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
            "×",
          ),
        ),
      ),
    ),
    list.length > v.shown
      ? el(
          "button",
          {
            class: "ghost",
            onclick: () => {
              v.shown += HISTORY_PAGE;
              fill($("historyBox"), historyBody(v));
            },
          },
          `Show more (${list.length - v.shown})`,
        )
      : null,
  );
}

function blocRunList(v) {
  if (!v.blocRuns.length) return el("div", { class: "card" }, el("p", { class: "empty" }, "No bloc has run yet."));
  return el(
    "div",
    { class: "card" },
    el(
      "ul",
      { class: "runs" },
      v.blocRuns.slice(0, v.shown).map((r) =>
        el(
          "li",
          {},
          runChip(r.status),
          el(
            "details",
            { class: "min0" },
            el(
              "summary",
              {},
              el("b", {}, r.bloc),
              el("span", { class: "muted small" }, ` · ${when(r.startedAt)} · ${sourceText(r.source)}`),
              r.result ? el("div", { class: "small clamp-2" }, r.result) : null,
            ),
            el("pre", { class: "code bloc-out" }, (r.lines || []).join("\n") || "…"),
            r.error ? el("p", { class: "small bad-text" }, friendlyError(r.error)) : null,
          ),
          el(
            "button",
            {
              class: "link",
              "aria-label": "Delete",
              onclick: async () => {
                try {
                  await api(`/blocs/runs/${encodeURIComponent(r.file)}`, { method: "DELETE" });
                  await v.reload();
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
            "×",
          ),
        ),
      ),
    ),
  );
}

function friendlyResult(result) {
  return (
    {
      "not-found": "couldn't find it on the page",
      "stopped-by-you": "you stopped it",
      "no-effect": "the page didn't move on",
      "blocked-site": "a site it isn't allowed on",
      "waiting-for-you": "it needed you to type something",
      "waiting-approval": "it waited for your OK",
      "approval-expired": "nobody answered in time",
      "skipped-slip": "skipped, as you chose",
    }[result] || (result || "").replace(/-/g, " ")
  );
}

// Skill runs: all, one skill's, failed ones or old ones.
function clearHistoryDialog(skill, task) {
  const who = skill ? `“${task || skill}”` : "all skills";
  const go = async (body, what) => {
    closeDialog();
    try {
      const r = await api("/runs/clear", { method: "POST", body: { skill: skill || null, ...body } });
      toast(`Removed ${plural(r.removed, "run")}${what}.`);
      await pollSlow();
      if (current.name === "history") VIEWS.history.reload();
      else route();
    } catch (err) {
      toast(err.message, true);
    }
  };
  openDialog(
    el("h2", {}, `Clear history of ${who}`),
    el(
      "p",
      { class: "muted" },
      "Only run logs are removed. Skills, schedules and recordings stay. “I saved you…” on Home counts only the runs that are left.",
    ),
    el(
      "div",
      { class: "stack" },
      el("button", { onclick: () => go({ status: "failed" }, " that failed") }, "Failed runs"),
      el("button", { onclick: () => go({ olderThanDays: 30 }, " older than 30 days") }, "Runs older than 30 days"),
      el("button", { class: "danger", onclick: () => go({}, "") }, `Every run of ${who}`),
      el("button", { class: "ghost", onclick: closeDialog }, "Cancel"),
    ),
  );
}

function clearBlocHistoryDialog() {
  const go = async (body) => {
    closeDialog();
    try {
      const r = await api("/blocs/runs/clear", { method: "POST", body });
      toast(`Removed ${plural(r.removed, "bloc run")}.`);
      VIEWS.history.reload();
    } catch (err) {
      toast(err.message, true);
    }
  };
  openDialog(
    el("h2", {}, "Clear bloc history"),
    el("p", { class: "muted" }, "Only run logs are removed. Your blocs and what they made stay."),
    el(
      "div",
      { class: "stack" },
      el("button", { onclick: () => go({ olderThanDays: 7 }) }, "Runs older than 7 days"),
      el("button", { class: "danger", onclick: () => go({}) }, "Every bloc run"),
      el("button", { class: "ghost", onclick: closeDialog }, "Cancel"),
    ),
  );
}
