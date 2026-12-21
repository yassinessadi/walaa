// ================================================================== HOME (screen 4)

VIEWS.home = {
  live: true,
  render() {
    const o = S.overview || { savedMinutesWeek: 0, runsWeek: 0, skillsOn: 0, mistakesWeek: 0, today: [], timeKnown: false };
    const headline =
      o.timeKnown && o.savedMinutesWeek
        ? `I saved you ${duration(o.savedMinutesWeek)} this week.`
        : o.runsWeek
          ? `I ran ${plural(o.runsWeek, "task")} for you this week.`
          : S.skills.length
            ? "Ready when you are."
            : "Show me a task, and I'll learn it.";
    const sub =
      o.timeKnown || !S.skills.length
        ? null
        : "Tell me how long each task takes you by hand (in a skill's review) and I'll count the time I save you.";

    return [
      el(
        "div",
        { class: "hero" },
        el("div", { class: "stack", style: "gap:8px" }, el("h1", {}, headline), sub ? el("p", { class: "muted" }, sub) : null),
        el(
          "div",
          { class: "counts" },
          el("div", { class: "count" }, el("b", {}, o.runsWeek), el("span", {}, "runs")),
          el("div", { class: "count" }, el("b", {}, o.skillsOn), el("span", {}, "skills on")),
          el(
            "div",
            { class: "count" },
            el("b", {}, o.mistakesWeek),
            el("span", {}, o.mistakesWeek === 1 ? "mistake" : "mistakes"),
          ),
        ),
      ),
      el(
        "div",
        { class: "grid-2" },
        el(
          "div",
          { class: "stack" },
          askCard(),
          S.pending.length ? needsCard(S.pending[0], false) : null,
          S.active ? runningCard() : null,
          skillsTable(),
        ),
        el("div", { class: "stack" }, todayCard(o.today), ...S.insights.slice(0, 2).map(noticedCard), setupCard()),
      ),
    ];
  },
};

function runningCard() {
  const a = S.active;
  const lines = a.lines.filter((l) => /^[✓✗⏸↷◌]/.test(l.trim())).slice(-4);
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Working now"),
      el("span", { class: "muted small" }, `${a.skill} · ${sourceText(a.source)} · started ${when(a.startedAt)}`),
    ),
    el(
      "ul",
      { class: "today" },
      lines.length
        ? lines.map((l) => el("li", {}, el("span", { class: "mono muted" }, ""), l.trim(), ""))
        : el("li", {}, "", "Starting the browser…", ""),
    ),
  );
}

const HOME_SKILLS = 6;
const HOME_TODAY = 6;

// The skills that ran most recently (or are scheduled) first; the rest are one click away.
function skillsTable() {
  if (!S.skills.length)
    return emptyState("No skills yet", "Show Walaa a task once in Chrome and it becomes a skill.", "#teach", "Teach a new task");
  const scheduled = (s) => (schedulesOf(s.name).length ? 1 : 0);
  const recent = (s) => (s.record && s.record.lastAt) || s.createdAt || "";
  const list = [...S.skills].sort((a, b) => scheduled(b) - scheduled(a) || recent(b).localeCompare(recent(a)));
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Your skills"),
      el("a", { class: "link", href: "#skills" }, `All ${S.skills.length} →`),
    ),
    el(
      "ul",
      { class: "skill-rows" },
      list.slice(0, HOME_SKILLS).map((s) => {
        const sch = schedulesOf(s.name);
        const last = lastRunOf(s.name);
        const [label, cls] = skillStatus(s);
        const next = sch
          .map((x) => x.nextRun)
          .filter(Boolean)
          .sort()[0];
        return el(
          "li",
          {},
          el(
            "a",
            { class: "min0", href: `#skill/${encodeURIComponent(s.name)}` },
            el("div", { class: "title clamp-1" }, s.task),
            el(
              "div",
              { class: "muted small clamp-1" },
              (s.hosts || []).join(" → ") || "any site",
              " · ",
              sch.length
                ? `${sch.map((x) => cronText(x.cron)).join(" + ")}${next ? `, next ${nextText(next)}` : ""}`
                : "on demand",
            ),
          ),
          last ? runChip(last.status) : el("span", { class: "muted small" }, "not run"),
          el("span", { class: `status ${cls}` }, label),
        );
      }),
    ),
  );
}

function setupCard() {
  const st = S.settings;
  if (!st) return null;
  const items = [
    [S.aiReady, "Connect an AI", "Claude, ChatGPT or Gemini: for Find for me and smarter skills."],
    [st.telegram.paired, "Connect Telegram", "Run skills, approve steps and search from your phone."],
    [st.claudeDesktop.connected, "Add Walaa to Claude Desktop", "Manage Walaa by chatting with Claude, no API key."],
  ];
  if (items.every(([done]) => done)) return null;
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Finish setting up"),
    el(
      "ul",
      { class: "setup" },
      items.map(([done, title, text]) =>
        el(
          "li",
          { class: done ? "done" : "" },
          el("span", { class: "tick" }, done ? "✓" : ""),
          el(
            "div",
            {},
            done ? el("b", {}, title) : el("a", { href: "#settings" }, el("b", {}, title)),
            el("div", { class: "muted small" }, text),
          ),
        ),
      ),
    ),
    el("p", { class: "muted small" }, "All optional. Walaa works on this computer without them."),
  );
}

function todayCard(today) {
  const items = [...(today || [])].reverse(); // newest first
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Today"),
      items.length > HOME_TODAY ? el("a", { class: "link", href: "#history" }, `${items.length - HOME_TODAY} more →`) : null,
    ),
    items.length
      ? el(
          "ul",
          { class: "today" },
          items
            .slice(0, HOME_TODAY)
            .map((e) =>
              el(
                "li",
                {},
                el("span", { class: "mono muted" }, hhmm(e.at)),
                el(
                  "span",
                  {},
                  `${e.skill}: `,
                  e.status === "done"
                    ? `finished, ${plural(e.stepsDone || 0, "step")}`
                    : (RUN_STATUS[e.status] || [e.status])[0].toLowerCase(),
                ),
                runChip(e.status),
              ),
            ),
        )
      : el("p", { class: "empty" }, "Nothing has run today yet."),
  );
}

function noticedCard(n) {
  const a = n.action || {};
  const go = () => {
    if (a.type === "schedule") location.hash = `#skill/${encodeURIComponent(a.skill)}`;
    else if (a.type === "review") location.hash = `#skill/${encodeURIComponent(a.skill)}`;
    else if (a.type === "make") {
      S.selected = new Set(a.recordings);
      location.hash = "#teach";
    } else if (a.type === "teach") {
      S.teach.plan = { task: a.task, sites: a.hosts || [], minutes: null };
      location.hash = "#teach";
    }
  };
  return el(
    "div",
    { class: "noticed" },
    el("div", { class: "label" }, el("span", { class: "orb", style: "width:12px;height:12px" }), "I noticed something"),
    el("h3", {}, n.title),
    el("p", { class: "small" }, n.text),
    el("button", { class: "primary", onclick: go }, a.label || "Teach me"),
  );
}
