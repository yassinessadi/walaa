// ================================================================== ASK WALAA
// One box on Home: say what you want, Walaa proposes ONE action in plain words, and
// nothing happens until you press the button (risky skill steps still ask as usual).

S.ask = { text: "", busy: false, proposal: null, asked: "" };

const ASK_VERBS = {
  open: "Open it",
  run_skill: "Run it",
  run_bloc: "Run it",
  schedule_skill: "Turn it on",
  write_bloc: "Write it",
  find: "Search",
  teach: "Teach it",
};

function askCard() {
  const A = S.ask;
  if (!S.aiReady) {
    return el(
      "div",
      { class: "card ask-card" },
      el("div", { class: "card-head" }, el("h2", {}, "Ask Walaa")),
      connectAiNote("and tell Walaa what you want in your own words: it picks the skill, the bloc or the search for you"),
    );
  }
  const ta = el(
    "textarea",
    {
      id: "askText",
      rows: 1,
      maxlength: 1500,
      dir: "auto",
      placeholder: "What do you want done? Say it in your own words…",
      "aria-label": "What do you want done?",
      disabled: A.busy,
    },
    A.text,
  );
  ta.addEventListener("input", () => {
    A.text = ta.value;
  });
  ta.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      form.requestSubmit();
    }
  });
  const go = el("button", { class: "primary", type: "submit", disabled: A.busy }, A.busy ? "Thinking…" : "Ask");
  const form = el("form", { class: "composer" }, ta, go);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    askWalaa(ta.value);
  });

  return el(
    "div",
    { class: "card ask-card", id: "askCard" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Ask Walaa"),
      A.proposal
        ? el(
            "button",
            {
              class: "link",
              onclick: () => {
                Object.assign(A, { proposal: null, asked: "", text: "" });
                redrawAsk();
              },
            },
            "Clear",
          )
        : null,
    ),
    form,
    A.busy
      ? el(
          "p",
          { class: "muted small" },
          S.aiLocal ? "Your local model is thinking. Small models take a few seconds, bigger ones a minute." : "Thinking…",
        )
      : null,
    A.proposal ? proposalView(A.proposal) : askExamples(),
    el(
      "p",
      { class: "muted small" },
      S.aiLocal
        ? "Your local model reads this on your computer. Nothing runs until you press the button."
        : `Your words and the names of your skills and blocs go to ${S.aiName}. Nothing runs until you press the button.`,
    ),
  );
}

function redrawAsk() {
  const old = $("askCard");
  if (old) old.replaceWith(askCard());
}

function askExamples() {
  const ex = [];
  const sk = S.skills.find((s) => Object.keys(s.variables || {}).length) || S.skills[0];
  if (sk) ex.push(`Run “${sk.task.length > 40 ? sk.task.slice(0, 38) + "…" : sk.task}”`);
  ex.push("Find a used PS5 in Rabat under 3000 DH", "Every weekday at 9, check prices and tell me the cheapest");
  if (S.blocs.length) ex.push(`What does “${S.blocs[0].title || S.blocs[0].name}” do?`);
  return el(
    "div",
    { class: "chips" },
    ex.map((t) => el("button", { type: "button", class: "chip", onclick: () => askWalaa(t) }, t)),
  );
}

async function askWalaa(text) {
  const A = S.ask;
  text = (text || "").trim();
  if (!text || A.busy) return;
  // A reply to Walaa's question is read together with what was asked before.
  const wish = A.proposal && A.proposal.action === "unclear" && A.asked ? `${A.asked}\nThey answered: ${text}` : text;
  Object.assign(A, { busy: true, text, proposal: null });
  redrawAsk();
  try {
    A.proposal = await api("/ask", { method: "POST", body: { text: wish.slice(0, 1500) } });
    A.asked = wish.slice(0, 1200);
    A.text = "";
  } catch (err) {
    toast(friendlyError(err.message), true);
  }
  A.busy = false;
  redrawAsk();
  if (A.proposal && A.proposal.action === "unclear") {
    const t = $("askText");
    if (t) t.focus();
  }
}

function proposalView(p) {
  const fields = el(
    "div",
    { class: "fields" },
    Object.entries(p.values || {}).map(([k, v]) => el("label", {}, k, el("input", { name: k, value: v, maxlength: 300 }))),
  );
  const values = () => Object.fromEntries([...fields.querySelectorAll("input[name]")].map((i) => [i.name, i.value]));
  const show = el("input", { type: "checkbox", checked: true });
  const go = ASK_VERBS[p.action] ? el("button", { class: "primary" }, ASK_VERBS[p.action]) : null;
  if (go)
    go.addEventListener("click", async () => {
      go.disabled = true;
      try {
        await doProposal(p, values(), show.checked);
      } catch (err) {
        toast(friendlyError(err.message), true);
        go.disabled = false;
      }
    });

  const what =
    {
      run_skill: () => [
        el("p", { class: "small" }, "Skill: ", el("b", {}, p.title)),
        fields,
        el("label", { class: "check small" }, show, "Show the browser while it works"),
        el("p", { class: "muted small" }, "Steps that send, pay, delete or publish still stop and ask you."),
      ],
      run_bloc: () => [el("p", { class: "small" }, "Bloc: ", el("b", {}, p.title)), fields],
      schedule_skill: () => [el("p", { class: "small" }, "Skill: ", el("b", {}, p.title), " · ", el("b", {}, p.when)), fields],
      write_bloc: () => [
        el("p", { class: "muted small clamp-2" }, p.text),
        el(
          "p",
          { class: "muted small" },
          "Walaa writes a bloc for this and opens it in the editor. Nothing is saved or run until you say so.",
        ),
      ],
      find: () => [el("p", { class: "small" }, "Search: ", el("b", {}, p.text), p.place ? ` · ${p.place}` : null)],
      open: () => [el("p", { class: "small mono clamp-1" }, p.url)],
      teach: () => [
        el("p", { class: "small" }, "New task: ", el("b", {}, p.text)),
        el("p", { class: "muted small" }, "You show it once in Chrome; Walaa learns it as a skill."),
      ],
      answer: () => [],
      unclear: () => [
        p.suggest
          ? el(
              "div",
              { class: "row" },
              p.suggest.map((s) =>
                el(
                  "button",
                  {
                    onclick: () =>
                      doProposal({ action: s, text: p.wish }, {}, true).catch((err) => toast(friendlyError(err.message), true)),
                  },
                  s === "teach" ? "Show it once (new skill)" : "Write a bloc for it",
                ),
              ),
            )
          : null,
      ],
    }[p.action] || (() => []);

  return el(
    "div",
    { class: `proposal ${p.action}` },
    el("p", { class: "proposal-say" }, el("span", { class: "orb" }), el("span", { dir: "auto" }, p.say)),
    ...what(),
    go
      ? el(
          "div",
          { class: "row" },
          go,
          el(
            "button",
            {
              onclick: () => {
                S.ask.proposal = null;
                redrawAsk();
              },
            },
            "Not this",
          ),
        )
      : null,
  );
}

async function doProposal(p, values, show) {
  const A = S.ask;
  const done = () => {
    Object.assign(A, { proposal: null, asked: "" });
    redrawAsk();
  };
  if (p.action === "run_skill") {
    await api("/runs", { method: "POST", body: { skill: p.name, values, show } });
    toast(`Running “${p.title}”.`);
    done();
    setTimeout(pollLive, 400);
  } else if (p.action === "run_bloc") {
    await api(`/blocs/${encodeURIComponent(p.name)}/run`, { method: "POST", body: { inputs: values } });
    toast(`Running “${p.title}”. Its output is under History → Blocs.`);
    done();
  } else if (p.action === "schedule_skill") {
    await api("/schedules", { method: "POST", body: { skill: p.name, cron: p.cron, values } });
    toast(`“${p.title}” will run ${p.when}.`);
    done();
    await pollSlow();
  } else if (p.action === "write_bloc") {
    A.busy = true;
    redrawAsk();
    try {
      const r = await api("/blocs/write", { method: "POST", body: { description: p.text.slice(0, 3000) } });
      A.busy = false;
      done();
      openBlocDraft(r.text);
      if (r.note) B.note = r.note;
      toast(
        r.check && r.check.ok
          ? "Here's your bloc. Read it, then Save or ▶ Run."
          : "Here's a first try: fix the marked line, then Save.",
      );
    } finally {
      A.busy = false;
    }
  } else if (p.action === "find") {
    S.findDraft = { query: p.text, location: p.place || "" };
    done();
    location.hash = "#find";
  } else if (p.action === "open") {
    if (safeUrl(p.url)) window.open(p.url, "_blank", "noopener");
    done();
  } else if (p.action === "teach") {
    S.teachDraft = p.text;
    done();
    location.hash = "#teach";
  }
}
