// ================================================================== TEACH (screen 1)

const SUGGESTIONS = [
  "Every morning I search YouTube for new anime episodes and open the first result",
  "Every Monday I copy unpaid invoices from my sheet and email each client a reminder",
  "When a lead fills my contact form, I add them to a Google Sheet",
];

VIEWS.teach = {
  live: false,
  render() {
    if (!S.teach.plan)
      api("/teach")
        .then((p) => {
          if (p && !S.teach.plan) {
            S.teach.plan = p;
            S.teach.showing = true;
            route();
          }
        })
        .catch(() => {});
    const step = S.teach.showing ? 2 : 1;
    return [
      el(
        "div",
        { class: "stepbar" },
        el(
          "ol",
          {},
          ["Tell", "Show", "Review", "Relax"].map((t, i) =>
            el("li", { class: i + 1 === step ? "on" : "" }, el("span", {}, i + 1), t),
          ),
        ),
        el("span", { class: "private" }, el("span", { class: "dot-ok" }), "Private · runs on this computer"),
      ),
      el(
        "div",
        { class: "ask-hero" },
        el("span", { class: "orb orb-lg" + (S.teach.busy ? " busy" : "") }),
        el("h1", {}, "What do you do every week that you wish you didn't?"),
      ),
      el(
        "div",
        { class: "grid-2" },
        el("div", { class: "stack" }, chatCard()),
        el("div", { class: "stack" }, understoodCard(), el("div", { id: "teachRecs" }, recordingsCard())),
      ),
    ];
  },
  refresh() {
    const box = $("teachRecs");
    if (box && !box.contains(document.activeElement)) box.replaceChildren(recordingsCard());
  },
};

function chatCard() {
  const ta = el("textarea", { placeholder: "Describe the task in your own words…", maxlength: 2000 }, S.teachDraft || ""); // from Ask Walaa
  S.teachDraft = "";
  const send = el("button", { class: "primary", type: "submit" }, "Send");
  const form = el("form", { class: "composer" }, ta, send);
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const text = ta.value.trim();
    if (!text) return;
    S.teach.messages.push({ who: "you", text });
    if (!S.aiReady) {
      S.teach.plan = { task: text.split(/\s+/).slice(0, 6).join(" "), sites: [], minutes: null, guess: true };
      S.teach.messages.push({
        who: "walaa",
        text: "Check the card on the right: give the task a short name and tell me which sites it uses. (Connect an AI in Settings and I'll work this out myself.)",
      });
      return route();
    }
    S.teach.busy = true;
    route();
    try {
      const u = await api("/understand", { method: "POST", body: { description: text } });
      S.teach.plan = { task: u.task, sites: u.sites, minutes: u.minutes, when: u.when, cron: u.cron, info: u };
      S.teach.messages.push({
        who: "walaa",
        text: u.sites.length
          ? `I'll watch only ${u.sites.join(" and ")}. Everything else stays hidden.`
          : "Which sites does this task use? Add them on the right.",
        sites: u.sites,
        extra: u.question,
      });
    } catch (err) {
      S.teach.messages.push({ who: "walaa", text: `I couldn't work it out (${err.message}). Fill in the card on the right.` });
      S.teach.plan = S.teach.plan || { task: text.split(/\s+/).slice(0, 6).join(" "), sites: [], minutes: null };
    }
    S.teach.busy = false;
    route();
  });
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "chat" },
      S.teach.messages.length
        ? S.teach.messages.map((m) =>
            el(
              "div",
              { class: `bubble ${m.who}` },
              m.text,
              m.sites && m.sites.length
                ? el(
                    "div",
                    { class: "chips" },
                    m.sites.map((h) => el("span", { class: "chip violet" }, `${h} · connected`)),
                  )
                : null,
              m.extra ? el("div", { class: "small muted" }, m.extra) : null,
            ),
          )
        : el("p", { class: "muted small" }, "For example:"),
      S.teach.busy ? el("div", { class: "bubble walaa" }, "Thinking…") : null,
    ),
    S.teach.messages.length
      ? null
      : el(
          "div",
          { class: "chips" },
          SUGGESTIONS.map((t) =>
            el(
              "button",
              {
                type: "button",
                class: "chip",
                style: "min-height:32px;border:0;cursor:pointer;white-space:normal;text-align:start",
                onclick: () => {
                  ta.value = t;
                  ta.focus();
                },
              },
              t,
            ),
          ),
        ),
    form,
  );
}

function understoodCard() {
  const p = S.teach.plan;
  if (!p) {
    return el(
      "div",
      { class: "card understood" },
      el("h2", {}, "What I understood"),
      el("p", { class: "empty" }, "Tell me the task, and I'll show you here what I'll watch before anything starts."),
    );
  }
  const task = el("input", { value: p.task || "", maxlength: 80, "aria-label": "Task name" });
  const sites = el("input", {
    value: (p.sites || []).join(", "),
    placeholder: "www.youtube.com, mail.google.com",
    "aria-label": "Sites",
  });
  const minutes = el("input", {
    type: "number",
    min: 1,
    max: 600,
    value: p.minutes || "",
    placeholder: "min",
    "aria-label": "Minutes",
  });
  const info = p.info || {};
  const showBtn = el("button", { class: "primary" }, S.teach.showing ? "Update" : "Show me once");
  showBtn.addEventListener("click", async () => {
    try {
      const plan = await api("/teach", {
        method: "POST",
        body: {
          task: task.value.trim(),
          sites: sites.value
            .split(",")
            .map((x) => x.trim())
            .filter(Boolean),
          minutes: parseFloat(minutes.value) > 0 ? parseFloat(minutes.value) : null,
          when: p.when || "",
          cron: p.cron || null,
        },
      });
      S.teach.plan = { ...p, ...plan };
      S.teach.showing = true;
      route();
    } catch (err) {
      toast(err.message, true);
    }
  });
  const first = (p.sites || [])[0];
  return el(
    "div",
    { class: "card understood" },
    el("h2", {}, "What I understood"),
    el(
      "dl",
      {},
      el("dt", {}, "Task"),
      el("dd", {}, task),
      info.when || p.when ? [el("dt", {}, "When"), el("dd", {}, info.when || p.when)] : null,
      el("dt", {}, "Watches"),
      el("dd", {}, sites),
      info.reads ? [el("dt", {}, "Reads"), el("dd", {}, info.reads)] : null,
      info.writes ? [el("dt", {}, "Writes"), el("dd", {}, info.writes)] : null,
      info.sends ? [el("dt", {}, "Sends"), el("dd", {}, info.sends)] : null,
      el("dt", {}, "Time"),
      el(
        "dd",
        {},
        el(
          "div",
          { class: "row" },
          el("div", { style: "width:110px" }, minutes),
          el("span", { class: "muted small" }, "min each time, your estimate"),
        ),
      ),
    ),
    info.risky ? el("p", { class: "small warn-text" }, `I'll always ask you before: ${info.risky}.`) : null,
    el(
      "p",
      { class: "small" },
      info.showTip || "Do the task once, then once more changing only what changes, so I learn which parts vary.",
    ),
    showBtn,
    S.teach.showing
      ? el(
          "div",
          { class: "card", style: "background:var(--ground);border:0" },
          el("h3", {}, "Now show me"),
          el(
            "ol",
            { class: "howto" },
            el("li", {}, "In Chrome, open ", first ? el("b", {}, first) : "the site", " where the task starts."),
            el("li", {}, "Click the Walaa icon. I've filled in the task and sites; press ", el("b", {}, "Start watching"), "."),
            el("li", {}, "Do the task, then press ", el("b", {}, "Done, I finished"), "."),
            el("li", {}, "Do it ", el("b", {}, "once more"), " with different values (another search, another order)."),
          ),
          el("p", { class: "muted small" }, "This page turns dark while I watch, so you always know I'm recording."),
          el(
            "button",
            {
              class: "link",
              onclick: async () => {
                await api("/teach", { method: "DELETE" }).catch(() => {});
                S.teach = { messages: [], plan: null, showing: false };
                route();
              },
            },
            "Start over",
          ),
        )
      : null,
  );
}

function recordingsCard() {
  for (const id of [...S.selected]) if (!S.recordings.some((r) => r.id === id)) S.selected.delete(id);
  const name = el("input", { placeholder: "skill name (optional)", maxlength: 40, "aria-label": "Skill name" });
  const useAi = el("input", { type: "checkbox", checked: S.aiReady, disabled: !S.aiReady });
  const make = el("button", { class: "primary" }, S.selected.size === 2 ? "Make skill from both" : "Make skill from 1 recording");
  make.addEventListener("click", async () => {
    make.disabled = true;
    make.textContent = useAi.checked ? `Learning… (asking ${S.aiName})` : "Learning…";
    const minutes = S.teach.plan && S.teach.plan.minutes;
    try {
      const s = await api("/skills", {
        method: "POST",
        body: { recordings: [...S.selected], name: name.value.trim() || null, ai: useAi.checked, minutesSaved: minutes || null },
      });
      S.selected.clear();
      await api("/teach", { method: "DELETE" }).catch(() => {});
      S.teach = { messages: [], plan: null, showing: false };
      toast(`Learned “${s.task}”. Review it before it runs on its own.`);
      await pollSlow();
      location.hash = `#skill/${encodeURIComponent(s.name)}`;
    } catch (err) {
      toast(err.message, true);
      make.disabled = false;
    }
  });
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Your recordings"),
      el("span", { class: "muted small" }, "pick one or two of the same task"),
    ),
    S.recordings.length
      ? el(
          "div",
          { class: "recs" },
          S.recordings.map((r) => {
            const sel = S.selected.has(r.id);
            const empty = r.typed + r.clicks === 0;
            const confirming = S.confirmDelete === r.id;
            return el(
              "div",
              {
                class: `rec${sel ? " selected" : ""}${empty ? " empty-rec" : ""}`,
                onclick: (e) => {
                  if (e.target.closest("button")) return;
                  if (sel) S.selected.delete(r.id);
                  else {
                    if (S.selected.size >= 2) S.selected.delete([...S.selected][0]);
                    S.selected.add(r.id);
                  }
                  VIEWS.teach.refresh();
                },
              },
              el("input", { type: "checkbox", checked: sel, tabindex: -1, "aria-label": `Pick ${r.task}` }),
              el(
                "div",
                {},
                el("div", { class: "title" }, r.task),
                el(
                  "div",
                  { class: "muted small" },
                  `${when(r.recordedAt)} · ${r.typed} typed · ${r.clicks} clicks · ${r.hosts.join(", ")}`,
                ),
                empty
                  ? el("div", { class: "note" }, "Nothing was recorded. Reload the extension and the tab, then try again.")
                  : null,
              ),
              confirming
                ? el(
                    "div",
                    { class: "row" },
                    el("button", { class: "link danger", onclick: () => deleteRecording(r.id) }, "Delete"),
                    el(
                      "button",
                      {
                        class: "link",
                        onclick: () => {
                          S.confirmDelete = null;
                          VIEWS.teach.refresh();
                        },
                      },
                      "Keep",
                    ),
                  )
                : el(
                    "button",
                    {
                      class: "link",
                      title: "Delete this recording",
                      "aria-label": "Delete",
                      onclick: () => {
                        S.confirmDelete = r.id;
                        VIEWS.teach.refresh();
                      },
                    },
                    "×",
                  ),
            );
          }),
        )
      : el("p", { class: "empty" }, "No recordings yet."),
    S.selected.size
      ? el(
          "div",
          { class: "form" },
          name,
          el(
            "label",
            { class: "check" },
            useAi,
            S.aiReady ? `Let ${S.aiName} name things and check risky steps` : "AI is off (connect one in Settings)",
          ),
          make,
        )
      : null,
  );
}

async function deleteRecording(id) {
  try {
    await api(`/recordings/${encodeURIComponent(id)}`, { method: "DELETE" });
    S.selected.delete(id);
    S.confirmDelete = null;
    await pollSlow();
    VIEWS.teach.refresh();
  } catch (err) {
    toast(err.message, true);
  }
}
