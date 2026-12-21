// ================================================================== SKILLS (list)

VIEWS.skills = {
  live: true,
  picking: false,
  picked: new Set(),
  render() {
    const v = this;
    for (const n of [...v.picked]) if (!skillByName(n)) v.picked.delete(n);
    const head = el(
      "div",
      { class: "page-head" },
      el(
        "div",
        {},
        el("h1", {}, "Skills"),
        el("p", { class: "muted" }, "Tasks Walaa learned by watching you. Open one to test it, schedule it or change it."),
      ),
      el(
        "div",
        { class: "row" },
        S.skills.length
          ? el(
              "button",
              {
                onclick: () => {
                  v.picking = !v.picking;
                  v.picked.clear();
                  render(true);
                },
              },
              v.picking ? "Done" : "Select",
            )
          : null,
        el("a", { class: "btn primary", href: "#teach" }, "+ Teach a new task"),
      ),
    );
    if (!S.skills.length)
      return [
        head,
        emptyState(
          "No skills yet",
          "Show Walaa a task once in Chrome and it becomes a skill you can run any time.",
          "#teach",
          "Teach a new task",
        ),
      ];

    const bar = v.picking
      ? el(
          "div",
          { class: "pickbar" },
          el("span", {}, v.picked.size ? `${plural(v.picked.size, "skill")} selected` : "Tick the skills to delete"),
          el(
            "button",
            { class: "danger", disabled: !v.picked.size, onclick: () => deleteSkills([...v.picked]) },
            "Delete selected",
          ),
        )
      : null;

    return [
      head,
      bar,
      el(
        "div",
        { class: "skills" },
        S.skills.map((s) => skillTile(s, v)),
      ),
    ];
  },
};

// Skills with the same task name are often a re-recording: say so, so they're easy to clean up.
function copiesOf(s) {
  return S.skills.filter((o) => o.name !== s.name && o.task.trim().toLowerCase() === s.task.trim().toLowerCase());
}

function skillTile(s, v) {
  const [label, cls] = skillStatus(s);
  const rec = s.record || {};
  const copy = copiesOf(s).length;
  const inner = [
    el("div", { class: "card-head" }, el("h3", { class: "clamp-2" }, s.task), el("span", { class: `status ${cls}` }, label)),
    el(
      "div",
      { class: "chips" },
      el("span", { class: "chip" }, plural(s.steps, "step")),
      Object.keys(s.variables).length
        ? el("span", { class: "chip violet" }, plural(Object.keys(s.variables).length, "value"))
        : null,
      s.asks ? el("span", { class: "chip amber" }, `asks you ${s.asks}×`) : null,
      copy ? el("span", { class: "chip red", title: "Another skill has the same name" }, "maybe a copy") : null,
    ),
    el(
      "div",
      { class: "tile-foot" },
      el("span", { class: "muted small" }, (s.hosts || []).join(" · ") || "any site"),
      rec.total
        ? el("span", { class: "small" }, runChip(rec.lastStatus), ` ${rec.successRate}% of ${rec.total}`)
        : el("span", { class: "muted small" }, "never run"),
    ),
  ];
  if (v.picking) {
    const box = el("input", { type: "checkbox", checked: v.picked.has(s.name), "aria-label": `Select ${s.task}` });
    box.addEventListener("change", () => {
      if (box.checked) v.picked.add(s.name);
      else v.picked.delete(s.name);
      render(true);
    });
    return el(
      "label",
      { class: `skill picking${v.picked.has(s.name) ? " on" : ""}` },
      el("div", { class: "row" }, box, el("span", { class: "mono muted small" }, s.name)),
      ...inner,
    );
  }
  return el("a", { class: "skill", href: `#skill/${encodeURIComponent(s.name)}` }, ...inner);
}

function deleteSkills(names) {
  confirmDialog(
    `Delete ${plural(names.length, "skill")}?`,
    "They go to the trash (Settings) for 7 days. Their schedules are removed; run history stays until you clear it.",
    "Delete",
    async () => {
      let done = 0;
      for (const n of names) {
        try {
          await api(`/skills/${encodeURIComponent(n)}`, { method: "DELETE" });
          done += 1;
        } catch (err) {
          toast(err.message, true);
        }
      }
      VIEWS.skills.picked.clear();
      VIEWS.skills.picking = false;
      toast(`Deleted ${plural(done, "skill")}.`);
      await pollSlow();
      render(true);
    },
  );
}

// ================================================================== SKILL (review one)

const PRESETS = [
  ["weekdays", "Weekdays", "1-5"],
  ["daily", "Every day", "*"],
  ["weekly", "Mondays", "1"],
];

VIEWS.skill = {
  live: false,
  skill: null,
  render(name) {
    const box = el("div", { class: "stack" }, el("p", { class: "muted" }, "Loading…"));
    Promise.all([api(`/skills/${encodeURIComponent(name)}`), api(`/skills/${encodeURIComponent(name)}/stats`)])
      .then(([s, stats]) => {
        this.skill = s;
        fill(box, reviewView(s, stats));
      })
      .catch((err) => box.replaceChildren(el("p", { class: "empty" }, err.message)));
    return box;
  },
  refresh() {
    const sch = $("reviewSchedules");
    if (sch && this.skill) fill(sch, scheduleList(this.skill.name));
  },
};

function stepLine(st) {
  const parts = [st.description];
  if (st.value) {
    const m = /^\{\{(\w+)\}\}$/.exec(st.value);
    parts.push(" ", m ? el("span", { class: "var" }, m[1]) : el("code", { class: "mono" }, st.value));
  }
  if (st.url && /^\{\{\w+\}\}$/.test(st.url)) parts.push(" ", el("span", { class: "var" }, st.url.slice(2, -2)));
  if (st.pick)
    parts.push(
      " ",
      el("span", { class: "chip", title: "Whatever is in that place of the list on the day" }, "changes each time"),
    );
  if (st.action === "read") parts.push(" → ", el("span", { class: "var", title: "Brought back each run" }, st.name));
  return parts;
}

function reviewView(s, stats) {
  const summary = skillByName(s.name) || {};
  const ready = (s.learnedFrom || 0) >= 2 && !(s.warnings || []).length;
  return [
    el("a", { class: "link back", href: "#skills" }, "← Skills"),
    el(
      "div",
      { class: "page-head" },
      el(
        "div",
        { class: "stack", style: "gap:8px" },
        el("h1", {}, s.task),
        el(
          "div",
          { class: "row" },
          el("span", { class: `chip ${ready ? "green" : "amber"}` }, ready ? "Ready" : "Learning · show me once more"),
          el("span", { class: "chip" }, `learned from ${plural(s.learnedFrom || 1, "recording")}`),
          el("span", { class: "chip mono" }, s.name),
        ),
      ),
      el(
        "div",
        { class: "row" },
        el("button", { class: "ghost danger", onclick: () => deleteSkills([s.name]) }, "Delete"),
        el("button", { class: "primary", onclick: () => openRun({ ...summary, ...s }) }, "▶ Test run"),
      ),
    ),
    trackRecord(s, stats),
    el(
      "div",
      { class: "grid-2" },
      el("div", { class: "stack" }, stepsCard(s), aiChanges(s)),
      el("div", { class: "stack" }, scheduleCard(s), editInWords(s), extendCard(s), timeCard(s)),
    ),
  ];
}

// How this skill's runs went, with a way to clear them.
function trackRecord(s, st) {
  if (!st.total)
    return el("p", { class: "muted small" }, "It hasn't run yet. Press Test run to try it with the browser visible.");
  return el(
    "div",
    { class: "strip" },
    el("div", {}, el("b", {}, st.total), el("span", {}, st.total === 1 ? "run" : "runs")),
    el("div", {}, el("b", {}, `${st.successRate}%`), el("span", {}, "finished")),
    el("div", {}, el("b", {}, st.failed), el("span", {}, "failed")),
    el("div", {}, el("b", {}, when(st.lastAt) || "—"), el("span", {}, "last run")),
    st.lastScore && st.lastScore.total
      ? el(
          "div",
          { title: "Steps of the last run that went the way you showed them" },
          el("b", {}, `${st.lastScore.done} of ${st.lastScore.total}`),
          el("span", {}, "steps went like you showed"),
        )
      : null,
    el(
      "div",
      { class: "row", style: "margin-inline-start:auto" },
      el("a", { class: "btn ghost", href: `#history/${encodeURIComponent(s.name)}` }, "See runs"),
      el("button", { class: "link danger", onclick: () => clearHistoryDialog(s.name, s.task) }, "Clear history"),
    ),
  );
}

// One list: what each step does, and a switch for "ask me first".
function stepsCard(s) {
  return el(
    "div",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Steps"), el("span", { class: "muted small" }, "Ask me first")),
    el(
      "ol",
      { class: "steps" },
      s.steps.map((st, i) => {
        const n = i + 1;
        const toggle = st.skip ? el("span") : st.action === "goto" ? el("span") : askSwitch(s, st, n);
        return el(
          "li",
          { class: st.skip ? "skipped" : st.needsApproval ? "ask" : "" },
          el(
            "div",
            {},
            st.skip ? el("span", { class: "skip-label" }, "Skipped: ") : null,
            st.needsApproval && !st.skip
              ? el("span", { class: "ask-label" }, st.secret ? "You type this yourself: " : "Asks you first: ")
              : null,
            stepLine(st),
            st.approvalReason ? el("div", { class: "why" }, st.approvalReason) : null,
            st.risky
              ? el(
                  "div",
                  { class: "lock" },
                  st.secret ? "🔒 Only you type this." : "🔒 Sending, paying, deleting or publishing always asks.",
                )
              : null,
            st.skip && st.skipReason ? el("div", { class: "why" }, st.skipReason) : null,
            st.risky ? null : skipButton(s, st, n),
          ),
          toggle,
        );
      }),
    ),
    (s.warnings || []).map((w) => el("p", { class: "small warn-text" }, w)),
    Object.keys(s.variables).length
      ? el(
          "div",
          { class: "chips" },
          Object.entries(s.variables).map(([k, v]) =>
            el(
              "span",
              { class: "chip violet", title: `last used: ${v.default}` },
              el("span", { class: "mono" }, k),
              ` · ${v.label || k}`,
            ),
          ),
        )
      : null,
    el(
      "p",
      { class: "muted small" },
      "Only on ",
      (s.allowedHosts || []).join(", ") || "any site",
      ". Walaa refuses to act anywhere else.",
    ),
  );
}

// Slips are kept, never deleted: bring one back, or skip a step you don't want any more.
function skipButton(s, st, n) {
  return el(
    "button",
    {
      class: "link small",
      onclick: async () => {
        try {
          await api(`/skills/${encodeURIComponent(s.name)}`, { method: "PATCH", body: { skips: { [n]: !st.skip } } });
          toast(st.skip ? `Step ${n} is back.` : `Step ${n} will be skipped.`);
          await pollSlow();
          route();
        } catch (err) {
          toast(err.message, true);
        }
      },
    },
    st.skip ? "Bring it back" : "Skip this step",
  );
}

function askSwitch(s, st, n) {
  const input = el("input", {
    type: "checkbox",
    checked: !!st.needsApproval,
    disabled: !!st.risky,
    "aria-label": `Ask me before step ${n}: ${st.description}`,
  });
  input.addEventListener("change", async () => {
    try {
      await api(`/skills/${encodeURIComponent(s.name)}`, { method: "PATCH", body: { approvals: { [n]: input.checked } } });
      toast(input.checked ? `Step ${n} will ask you first.` : `Step ${n} won't ask any more.`);
      await pollSlow();
      route();
    } catch (err) {
      input.checked = !input.checked;
      toast(err.message, true);
    }
  });
  return el("label", { class: "switch" }, input, el("span"));
}

function aiChanges(s) {
  if (!s.ai || !s.ai.changes) return null;
  const c = s.ai.changes;
  return el(
    "details",
    { class: "card fold" },
    el(
      "summary",
      {},
      el("h2", {}, "What the AI changed"),
      el("span", { class: "muted small" }, c.length ? plural(c.length, "change") : "nothing"),
    ),
    s.ai.request ? el("p", { class: "small" }, `You asked: “${s.ai.request}”`) : null,
    s.ai.summary ? el("p", { class: "muted small" }, s.ai.summary) : null,
    c.length
      ? el(
          "div",
          { class: "diff" },
          c.flatMap((x) =>
            x.kind === "variable"
              ? [
                  el("div", { class: "del" }, `- ${x.from} (${x.fromLabel})`),
                  el("div", { class: "add" }, `+ ${x.to} (${x.toLabel})`),
                ]
              : x.kind === "description"
                ? [
                    el("div", {}, `step ${x.step}`),
                    el("div", { class: "del" }, `- ${x.from}`),
                    el("div", { class: "add" }, `+ ${x.to}`),
                  ]
                : [el("div", {}, `step ${x.step}`), el("div", { class: "add" }, `+ asks you first: ${x.reason}`)],
          ),
        )
      : null,
  );
}

function editInWords(s) {
  const ta = el("textarea", {
    placeholder: "e.g. Call the search box “anime name”, and ask me before opening a video",
    maxlength: 1000,
    rows: 3,
  });
  const btn = el("button", { class: "primary", disabled: !S.aiReady }, "Update skill");
  btn.addEventListener("click", async () => {
    if (!ta.value.trim()) return toast("Write what you want to change.", true);
    btn.disabled = true;
    btn.textContent = "Updating…";
    try {
      const updated = await api(`/skills/${encodeURIComponent(s.name)}/edit`, {
        method: "POST",
        body: { instruction: ta.value },
      });
      toast(updated.ai && updated.ai.summary ? updated.ai.summary : "Updated.");
      await pollSlow();
      route();
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
      btn.textContent = "Update skill";
    }
  });
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Change it in words"),
    ta,
    el("div", { class: "row" }, btn),
    S.aiReady
      ? el(
          "p",
          { class: "muted small" },
          `${S.aiName} can rename things, reword steps and add checkpoints. To change what a step does, show me the task again.`,
        )
      : connectAiNote("to edit skills in words"),
  );
}

// Bigger tasks: a bloc can run this skill as one step among others (loops, conditions, the AI, other skills).
function extendCard(s) {
  const vars = Object.entries(s.variables || {});
  const withValues = vars.length ? ` with ${vars.map(([k, v]) => `${k} = "${v.default ?? ""}"`).join(", ")}` : "";
  const text = `bloc "${s.task.replace(/"/g, "'")} and more"
about "Runs ${s.name}, then does more with the result"

run skill ${s.name}${withValues} -> status
if {status} is "done":
  tell me "${s.name} finished"
else:
  tell me "${s.name} ended: {status}"`;
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Make it part of a bigger task"),
    el(
      "p",
      { class: "muted small" },
      "Use this skill as one step in a bloc: repeat it, run it for a list of values, ask the AI about the result, or chain it with other skills.",
    ),
    el("div", { class: "row" }, el("button", { onclick: () => openBlocDraft(text) }, "Start a bloc with it")),
  );
}

function scheduleCard(s) {
  let preset = "weekdays";
  const time = el("input", { type: "time", value: "09:00", "aria-label": "Time" });
  const seg = el(
    "div",
    { class: "seg", role: "group", "aria-label": "How often" },
    PRESETS.map(([key, label]) =>
      el(
        "button",
        {
          type: "button",
          class: key === preset ? "on" : "",
          onclick: (e) => {
            preset = key;
            seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget));
          },
        },
        label,
      ),
    ),
  );
  const show = el("input", { type: "checkbox" });
  const vars = el("div", { class: "form" }, ...variableInputs(s));
  const turnOn = el("button", { class: "primary", id: "turnOn" }, "Turn it on");
  turnOn.addEventListener("click", async () => {
    const [h, m] = (time.value || "09:00").split(":").map((x) => String(+x));
    const dow = PRESETS.find((p) => p[0] === preset)[2];
    try {
      const sch = await api("/schedules", {
        method: "POST",
        body: { skill: s.name, cron: `${m} ${h} * * ${dow}`, values: readValues(vars), show: show.checked },
      });
      toast(`It's on. Next run ${nextText(sch.nextRun)}.`);
      await pollSlow();
      VIEWS.skill.refresh();
    } catch (err) {
      toast(err.message, true);
    }
  });
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Run it on its own"),
    el("div", { id: "reviewSchedules" }, ...scheduleList(s.name)),
    seg,
    el(
      "div",
      { class: "row" },
      el("div", { style: "width:140px" }, time),
      el("span", { class: "muted small" }, `${tzCity} time`),
    ),
    Object.keys(s.variables).length
      ? el("details", {}, el("summary", { class: "small" }, "Values to use each time"), vars)
      : null,
    el("label", { class: "check" }, show, "Show the browser when it runs"),
    el("div", { class: "row" }, turnOn),
  );
}

function scheduleList(name) {
  const list = schedulesOf(name);
  if (!list.length) return [el("p", { class: "muted small" }, "Not scheduled: it runs only when you press Test run.")];
  return list.map((x) =>
    el(
      "div",
      { class: "row", style: "justify-content:space-between" },
      el(
        "span",
        {},
        el("span", { class: "status on" }, `On · ${cronText(x.cron)}`),
        el("span", { class: "muted small" }, ` · next ${nextText(x.nextRun)}`),
      ),
      el("button", { class: "link danger", onclick: () => removeSchedule(x.id) }, "Turn off"),
    ),
  );
}

async function removeSchedule(id) {
  try {
    await api(`/schedules/${id}`, { method: "DELETE" });
    toast("Turned off.");
    await pollSlow();
    VIEWS.skill.refresh();
  } catch (err) {
    toast(err.message, true);
  }
}

function timeCard(s) {
  const input = el("input", {
    type: "number",
    min: 1,
    max: 600,
    value: s.minutesSaved || "",
    placeholder: "min",
    style: "width:100px",
  });
  const save = el("button", {}, "Save");
  save.addEventListener("click", async () => {
    const v = parseFloat(input.value);
    try {
      await api(`/skills/${encodeURIComponent(s.name)}`, { method: "PATCH", body: { minutesSaved: v > 0 ? v : null } });
      toast("Saved. I'll count the time I save you.");
      pollSlow();
    } catch (err) {
      toast(err.message, true);
    }
  });
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Time it takes you"),
    el("div", { class: "row" }, input, el("span", { class: "muted small" }, "minutes by hand"), save),
    el("p", { class: "muted small" }, "Counted in “I saved you … this week” on Home."),
  );
}
