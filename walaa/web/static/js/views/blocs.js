// ================================================================== BLOCS (lang-bloc)
// #blocs is a new bloc, #blocs/<name> opens one. B holds the editor's state across re-renders.

const BLOC_EXAMPLES = [
  [
    "Hello",
    "Says hello: the smallest bloc",
    `bloc "Hello"
about "My first bloc: says hello"
input who = "friend"

tell me "Hello {who}!"
return "said hello to {who}"`,
  ],
  [
    "Price watch",
    "Searches every morning, tells you the cheapest",
    `bloc "Price watch"
about "Looks for offers every morning and tells me the cheapest"
when weekdays at 09:00
input item = "PS5"
input city = "Rabat"

find "used {item} in {city}" -> offers
if {offers.count} is 0:
  stop "No offers today"
tell me "{offers.count} offers. Cheapest pick: {offers.first.title} at {offers.first.price}"`,
  ],
  [
    "Ask before",
    "Asks you, then runs a skill",
    `bloc "Watch something"
about "Asks me first, then opens the anime search skill"
input show = "naruto"

ask me "Search for {show} now?" -> ok
if ok is no:
  stop "Not now"
run skill find-anime with search = "{show}" -> status
tell me "Search finished: {status}"`,
  ],
  [
    "For each",
    "Runs a skill for a list of values",
    `bloc "Several searches"
about "Runs one skill for each line of a list"
input shows = "naruto, one piece, bleach"

for each show in {shows}:
  run skill find-anime with search = "{show}" -> status
  tell me "{show}: {status}"`,
  ],
  [
    "Price drop alert",
    "Tells you only when the price goes down",
    `bloc "Price drop alert"
about "Checks offers twice a day and tells me only when the cheapest one is cheaper than last time"
when every 12 hours
input item = "iPhone 13"
input city = "Casablanca"

try 2 times:
  find "used {item} in {city}" -> offers
if it fails:
  stop "The search didn't work this time: {error}"
set deal = {offers.cheapest}
if deal is empty:
  stop "No prices in today's results"
set price = {deal.price}
recall cheapest -> before
if before is empty:
  tell me "{item}: watching from {price}. {deal.title} {deal.url}"
  remember cheapest = {price}
else if {price} < {before}:
  tell me "{item} is cheaper: {price} (was {before}). {deal.title} {deal.url}"
  remember cheapest = {price}`,
  ],
  [
    "Page watch",
    "Tells you when a page says something",
    `bloc "Back in stock"
about "Reads a shop page every hour and tells me once when it's back in stock"
when every 1 hour
input url = "https://example.com/product"
input words = "in stock"

recall told -> already
if already is yes:
  stop "Already told you"
try 2 times:
  read page "{url}" -> page
if {page} contains "{words}":
  tell me "It says “{words}” now: {url}"
  remember told = yes`,
  ],
  [
    "Daily brief",
    "A morning summary of news on a topic",
    `bloc "Morning brief"
about "Every morning: the news on a topic in 5 short lines"
when weekdays at 08:00
input topic = "AI in Morocco"

try 2 times:
  find "latest news {topic}" -> news
ask ai "Summarize in 5 short lines with the source of each: {news}" -> brief
tell me "{brief}"`,
  ],
  [
    "New on YouTube",
    "A tool, every morning: the top 10 videos for a topic, and which are new",
    `bloc "New on YouTube"
about "Every morning: the top 10 YouTube videos for a topic; new ones get 🆕"
input topic = "top 10 anime 2026"
when daily at 09:00

try 2 times:
  use tool youtube.search with query = topic, count = 10 -> videos
recall seen -> before
set new = 0
for each v in videos:
  if v.url in before:
    tell me "{v.rank}. {v.title} ({v.channel})"
  else:
    tell me "🆕 {v.rank}. {v.title} ({v.channel}) {v.url}"
    set new = new + 1
remember seen = join(pick(videos, "url"), " ")
tell me "{new} new since last time"`,
  ],
  [
    "Top of the year",
    "The best K-dramas (or anime, movies) of a year by rating, saved as a table, every day",
    `bloc "Top K-dramas"
about "Every day: the 10 best-rated K-dramas of the year, with reviews, saved as a table; new ones get 🆕"
input kind = "kdrama"
input year = "2026"
when daily at 09:00

try 2 times:
  use tool titles.top with kind = kind, year = year, count = 10, deep = "yes" -> top
use tool sheet.save with sheet = "top {kind} {year}", rows = top
recall seen -> before
for each t in top:
  if t.url in before:
    tell me "{t.rank}. {t.title} ★{t.score} ({t.votes} votes)"
  else:
    tell me "🆕 {t.rank}. {t.title} ★{t.score} ({t.votes} votes) {t.url}"
remember seen = join(pick(top, "url"), " ")
tell me "Saved in the sheet “top {kind} {year}” (data/sheets)"`,
  ],
  [
    "Save to a sheet",
    "Tools together: search YouTube, keep each video as a row you open in Excel",
    `bloc "Save to a sheet"
about "Adds the top videos for a topic to a spreadsheet (data/sheets/videos.csv)"
input topic = "learn python"

use tool youtube.search with query = topic, count = 5 -> videos
for each v in videos:
  use tool sheet.add_row with sheet = "videos", day = today(), topic = topic, title = v.title, link = v.url
tell me "Added {len(videos)} rows to the sheet “videos”"`,
  ],
  [
    "Best value",
    "Lists, a function and a loop: ranks offers under your budget",
    `bloc "Best value"
about "Finds offers and lists the 3 cheapest under my budget, with what I save"
input item = "PS5"
input budget = 5000

define saving(price):
  return budget - price

try 2 times:
  find "used {item} Morocco" -> offers
if it fails:
  stop "The search didn't work: {error}"
set picks = []
for each o in offers.priced:
  if o.price > budget:
    next
  add "{o.title}: {o.price} (saves {saving(o.price)})" to picks
  if len(picks) is 3:
    leave loop
if picks is empty:
  stop "Nothing under {budget} today"
tell me "Under {budget}:\n" + join(picks, "\n")`,
  ],
  [
    "Small agent",
    "An AI agent that picks its own steps",
    `bloc "Deal hunter"
about "A small agent that compares offers and asks me before anything"
input item = "PS5"

agent "deal hunter" -> best:
  goal "Find the 3 best offers for a used {item} in Morocco and explain why"
  can find, read page, tell me, ask me
  max steps 6
tell me "{best}"`,
  ],
  [
    "Make an app",
    "Makes a small page you can open",
    `bloc "Tip calculator"
about "Makes a small page I can open in my browser"

make page "a tip calculator: bill, tip %, number of people; big friendly buttons" -> page
tell me "Your page is ready: {page}"`,
  ],
];

const B = {
  key: null,
  name: null,
  text: "",
  saved: "",
  check: null,
  runId: null,
  inputs: {},
  reference: "",
  made: [],
  runs: [],
  active: [],
  note: "",
  tab: "output",
};
const blocDirty = () => B.text !== B.saved;

// Open the editor with a new, unsaved bloc (used by examples and by "Start a bloc with it" on a skill).
function openBlocDraft(text) {
  Object.assign(B, { key: "", name: null, text, saved: "", check: null, runId: null, inputs: {}, note: "", tab: "output" });
  if (location.hash === "#blocs") route();
  else location.hash = "#blocs";
  checkBloc(true);
}

VIEWS.blocs = {
  live: false,
  render(arg) {
    if (B.key !== (arg || "")) {
      // Opening another bloc. A new, unsaved draft is kept while you look around.
      Object.assign(B, {
        key: arg || "",
        name: arg,
        text: arg ? "" : B.text,
        saved: "",
        check: null,
        runId: null,
        inputs: {},
        note: "",
      });
      if (arg) {
        api(`/blocs/${encodeURIComponent(arg)}`)
          .then((b) => {
            Object.assign(B, { text: b.text, saved: b.text, check: b.check });
            if (current.name === "blocs" && current.arg === arg) route();
          })
          .catch((err) => {
            toast(err.message, true);
            location.hash = "#blocs";
          });
      }
    }
    if (!arg && !B.text) {
      B.text = BLOC_EXAMPLES[0][2];
      checkBloc(true);
    }
    if (!B.reference)
      api("/blocs/reference")
        .then((r) => {
          B.reference = r.reference;
        })
        .catch(() => {});
    loadBlocExtras();
    return [
      el(
        "div",
        { class: "page-head" },
        el(
          "div",
          {},
          el("h1", {}, "Blocs"),
          el(
            "p",
            { class: "muted" },
            "Little programs in plain words: run your skills, ask the AI, search, make pages and tools, even small agents. Risky steps still ask you first.",
          ),
        ),
        el(
          "a",
          {
            class: "btn primary",
            href: "#blocs",
            onclick: (e) => {
              e.preventDefault();
              newBloc();
            },
          },
          "+ New bloc",
        ),
        el("a", { class: "btn", href: "/app/editor", title: "Build a bloc by dragging steps and tools" }, "◇ Visual editor"),
      ),
      el(
        "div",
        { class: "bloc-layout" },
        el("aside", { class: "stack bloc-side" }, blocList(), blocExamples()),
        el("div", { class: "stack min0" }, blocEditor(), blocPanel()),
      ),
    ];
  },
  refresh() {
    const list = $("blocList");
    if (list) list.replaceWith(blocList());
  },
};

function newBloc() {
  if (blocDirty() && B.text.trim() && !B.name) {
    confirmDialog("Start a new bloc?", "What's in the editor isn't saved and will be replaced.", "Start new", () =>
      openBlocDraft(""),
    );
    return;
  }
  openBlocDraft("");
}

async function loadBlocExtras() {
  try {
    const [made, runs, active] = await Promise.all([api("/blocs/made"), api("/blocs/runs?limit=30"), api("/blocs/active")]);
    const following = B.runId;
    Object.assign(B, { made, runs, active });
    if (current.name !== "blocs") return;
    const panel = $("blocPanel");
    if (panel && (following || B.active.length || B.tab !== "write")) panel.replaceWith(blocPanel());
  } catch {
    /* the offline banner says enough */
  }
}

// While a bloc runs, follow its output closely.
setInterval(() => {
  if (current.name === "blocs" && (B.runId || B.active.length)) loadBlocExtras();
}, 1500);

// ------------------------------------------------------------------ checking as you type

let checkTimer;
function checkBloc(now = false) {
  clearTimeout(checkTimer);
  checkTimer = setTimeout(
    async () => {
      try {
        B.check = await api("/blocs/check", { method: "POST", body: { text: B.text } });
      } catch {
        return;
      }
      $("blocCheck")?.replaceWith(blocCheckLine());
      $("blocInputs")?.replaceWith(blocInputs());
      paintCode();
    },
    now ? 0 : 450,
  );
}

function blocCheckLine() {
  const c = B.check;
  if (!c) return el("div", { id: "blocCheck", class: "bloc-status" }, el("span", { class: "muted small" }, "Checking…"));
  if (c.ok) {
    return el(
      "div",
      { id: "blocCheck", class: "bloc-status ok" },
      el("span", { class: "chip green" }, "✓ Looks right"),
      c.when ? el("span", { class: "chip violet" }, `runs ${c.when}`) : null,
      c.about ? el("span", { class: "muted small clamp-1" }, c.about) : null,
    );
  }
  return el(
    "div",
    { id: "blocCheck", class: "bloc-status" },
    c.errors.map((e) =>
      el(
        "div",
        { class: "bloc-err" },
        e.line ? el("button", { class: "link", onclick: () => goToLine(e.line) }, `Line ${e.line}`) : null,
        " ",
        e.message,
      ),
    ),
  );
}

function goToLine(n) {
  const ta = $("blocText");
  const lines = ta.value.split("\n");
  const start = lines.slice(0, n - 1).join("\n").length + (n > 1 ? 1 : 0);
  ta.focus();
  ta.setSelectionRange(start, start + (lines[n - 1] || "").length);
}

// ------------------------------------------------------------------ the code editor (textarea over a colored copy)

const BLOC_WORDS =
  /^(\s*)(bloc|about|when|input|set|tell me|ask me|ask ai|find|run skill|use bloc|use tool|open|make bloc|teach|schedule skill|wait|leave loop|stop loop|stop|return|make page|make extension|make file|read page|remember|recall|forget|else if|if it fails|if|else|otherwise|on error|repeat while|repeat until|repeat|while|until|for each|try|define|call|add|remove|next|break|continue|agent|goal|can|max steps)\b/;

const escapeHtml = (t) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const BLOC_TOKENS =
  /("(?:[^"\\]|\\.)*"?)|(\{[A-Za-z_][\w.]*\})|(->\s*[A-Za-z_]\w*)|\b(is not|is empty|is|contains|and|or|not|with|in|times|at|to|from|yes|no|nothing)\b|\b([A-Za-z_]\w*)(?=\()/g;
const span = (cls, text) => `<span class="${cls}">${text}</span>`;
const paintRefs = (text) => escapeHtml(text).replace(/\{[A-Za-z_][\w.]*\}/g, (m) => span("t-ref", m));

// Where a "# comment" starts: a # at the start or after a space, outside "quotes" (-1 if none).
function commentAt(line) {
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === "\\" && quoted) i += 1;
    else if (line[i] === '"') quoted = !quoted;
    else if (line[i] === "#" && !quoted && (i === 0 || /\s/.test(line[i - 1]))) return i;
  }
  return -1;
}

// Colors one line. Every piece is escaped, so a bloc's text can never become HTML.
function paintLine(line) {
  const hash = commentAt(line);
  let code = hash >= 0 ? line.slice(0, hash) : line;
  const note = hash >= 0 ? span("t-note", escapeHtml(line.slice(hash))) : "";
  let out = "";
  const w = BLOC_WORDS.exec(code);
  if (w) {
    out = escapeHtml(w[1]) + span("t-kw", escapeHtml(w[2]));
    code = code.slice(w[0].length);
  }
  let last = 0;
  for (const m of code.matchAll(BLOC_TOKENS)) {
    out += escapeHtml(code.slice(last, m.index));
    if (m[1]) out += span("t-str", paintRefs(m[1]));
    else if (m[2]) out += span("t-ref", escapeHtml(m[2]));
    else if (m[3]) out += span("t-out", escapeHtml(m[3]));
    else if (m[4]) out += span("t-op", escapeHtml(m[4]));
    else out += span("t-out", escapeHtml(m[5])); // a function call: len(…), your own define
    last = m.index + m[0].length;
  }
  return out + escapeHtml(code.slice(last)) + note;
}

function paintCode() {
  const view = $("blocPaint");
  const gutter = $("blocGutter");
  if (!view) return;
  const lines = B.text.split("\n");
  const bad = B.check && !B.check.ok ? B.check.errors.map((e) => e.line) : [];
  view.innerHTML = lines.map((l, i) => `<div class="${bad.includes(i + 1) ? "bad" : ""}">${paintLine(l) || " "}</div>`).join("");
  fill(
    gutter,
    lines.map((_, i) => el("div", { class: bad.includes(i + 1) ? "bad" : "" }, i + 1)),
  );
}

function blocEditor() {
  const nameInput = el("input", {
    value: B.name || "",
    class: "mono",
    maxlength: 50,
    placeholder: "price-watch",
    spellcheck: "false",
    "aria-label": "Bloc name",
  });
  const ta = el(
    "textarea",
    { id: "blocText", spellcheck: "false", autocapitalize: "off", wrap: "off", "aria-label": "Bloc" },
    B.text,
  );
  const paint = el("pre", { id: "blocPaint", class: "code-paint", "aria-hidden": "true" });
  const gutter = el("div", { id: "blocGutter", class: "code-gutter", "aria-hidden": "true" });
  const dirtyChip = el("span", { class: "chip amber", hidden: !blocDirty() }, "not saved");
  const sync = () => {
    paint.scrollTop = ta.scrollTop;
    paint.scrollLeft = ta.scrollLeft;
    gutter.scrollTop = ta.scrollTop;
  };
  ta.addEventListener("scroll", sync);
  ta.addEventListener("input", () => {
    B.text = ta.value;
    dirtyChip.hidden = !blocDirty();
    paintCode();
    sync();
    checkBloc();
  });
  ta.addEventListener("keydown", (e) => {
    // Tab indents (blocks are made with indentation); Shift+Tab leaves the box as usual.
    if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
      ta.dispatchEvent(new Event("input"));
    }
    if (e.key === "s" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      saveBtn.click();
    }
  });

  const save = async () => {
    const name = nameInput.value.trim();
    if (!/^[a-z0-9][a-z0-9-]{0,49}$/.test(name)) {
      toast("Give it a short name: lowercase letters, digits and dashes, like price-watch.", true);
      nameInput.focus();
      return null;
    }
    const r = await api(`/blocs/${name}`, { method: "PUT", body: { text: B.text } });
    Object.assign(B, { saved: B.text, check: r.check });
    await pollSlow();
    if (B.name !== name) {
      B.name = name;
      B.key = name;
      location.hash = `#blocs/${name}`;
    } else {
      $("blocCheck").replaceWith(blocCheckLine());
      dirtyChip.hidden = true;
    }
    return name;
  };
  const saveBtn = el(
    "button",
    {
      title: "Ctrl+S",
      onclick: async () => {
        try {
          if (await save()) toast(B.check && B.check.ok ? "Saved." : "Saved, but fix the marked line before running it.");
        } catch (err) {
          toast(err.message, true);
        }
      },
    },
    "Save",
  );
  const runBtn = el(
    "button",
    {
      class: "primary",
      onclick: async () => {
        try {
          const name = blocDirty() || !B.name ? await save() : B.name;
          if (!name) return;
          const inputs = Object.fromEntries(Object.entries(B.inputs).filter(([k]) => k in ((B.check && B.check.inputs) || {})));
          const r = await api(`/blocs/${name}/run`, { method: "POST", body: { inputs } });
          Object.assign(B, { runId: r.id, tab: "output" });
          toast("Running…");
          loadBlocExtras();
        } catch (err) {
          toast(err.message, true);
        }
      },
    },
    "▶ Run",
  );

  const card = el(
    "div",
    { class: "card bloc-editor" },
    el(
      "div",
      { class: "bloc-toolbar" },
      el(
        "div",
        { class: "row min0" },
        el("b", { class: "clamp-1" }, B.name ? (B.check && B.check.name) || B.name : "New bloc"),
        dirtyChip,
      ),
      el(
        "div",
        { class: "row" },
        el("label", { class: "inline-name" }, "Name", nameInput),
        saveBtn,
        runBtn,
        el(
          "a",
          {
            class: "btn",
            href: B.name ? `/app/editor?bloc=${encodeURIComponent(B.name)}` : "/app/editor",
            title: "The same bloc as steps you drag and join (save it here first)",
          },
          "◇ Open as steps",
        ),
        B.name
          ? el(
              "button",
              {
                class: "link danger",
                onclick: () =>
                  confirmDialog(
                    `Delete the bloc “${B.name}”?`,
                    "Its file and its schedule are removed. Its run history and things it made stay until you clear them.",
                    "Delete",
                    async () => {
                      try {
                        await api(`/blocs/${B.name}`, { method: "DELETE" });
                        B.saved = "";
                        B.text = "";
                        await pollSlow();
                        location.hash = "#blocs";
                        toast("Deleted.");
                      } catch (err) {
                        toast(err.message, true);
                      }
                    },
                  ),
              },
              "Delete",
            )
          : null,
      ),
    ),
    el("div", { class: "code-box" }, gutter, el("div", { class: "code-area" }, paint, ta)),
    blocCheckLine(),
    blocInputs(),
    el("p", { class: "muted small" }, "Tab indents · Ctrl+S saves · lines ending with “:” hold the indented lines under them."),
  );
  queueMicrotask(paintCode);
  return card;
}

function blocInputs() {
  const inputs = (B.check && B.check.ok && B.check.inputs) || {};
  const keys = Object.keys(inputs);
  if (!keys.length) return el("div", { id: "blocInputs" });
  return el(
    "div",
    { id: "blocInputs", class: "fields" },
    keys.map((k) =>
      el(
        "label",
        {},
        `${k} (this run)`,
        el("input", {
          value: B.inputs[k] ?? inputs[k] ?? "",
          oninput: (e) => {
            B.inputs[k] = e.target.value;
          },
        }),
      ),
    ),
  );
}

// ------------------------------------------------------------------ the panel under the editor

const BLOC_TABS = [
  ["output", "Output"],
  ["write", "Write with AI"],
  ["help", "How to write"],
  ["made", "Made"],
  ["runs", "Runs"],
];

function blocPanel() {
  const body = { output: blocOutput, write: blocWriter, help: blocHelp, made: madeList, runs: blocRunsList }[B.tab]();
  return el(
    "div",
    { class: "card", id: "blocPanel" },
    el(
      "div",
      { class: "tabs", role: "tablist" },
      BLOC_TABS.map(([k, label]) =>
        el(
          "button",
          {
            type: "button",
            role: "tab",
            "aria-selected": String(B.tab === k),
            class: B.tab === k ? "on" : "",
            onclick: () => {
              B.tab = k;
              $("blocPanel").replaceWith(blocPanel());
            },
          },
          label,
          k === "output" && B.active.length ? " ●" : k === "made" && B.made.length ? ` ${B.made.length}` : "",
        ),
      ),
    ),
    body,
  );
}

function runLines(r) {
  return el("pre", { class: "code bloc-out", "aria-live": "polite" }, (r.lines || []).join("\n") || "…");
}

function blocOutput() {
  const live = B.active.find((r) => r.id === B.runId) || (!B.runId && B.active.find((r) => r.bloc === B.name));
  const done = !live && B.runId ? B.runs.find((r) => r.id === B.runId) : null;
  const last = !live && !done && B.name ? B.runs.find((r) => r.bloc === B.name) : null;
  if (done && B.runId) B.runId = null; // finished: stop following, keep showing it
  const r = live || done || last;
  if (!r) return el("p", { class: "empty" }, "Press ▶ Run to see what the bloc does here, line by line.");
  return el(
    "div",
    { class: "stack", style: "gap:12px" },
    el(
      "div",
      { class: "row" },
      live ? el("span", { class: "chip violet" }, "Running…") : runChip(r.status),
      el(
        "span",
        { class: "muted small" },
        live ? `started ${when(r.startedAt)}` : `${last ? "last run, " : ""}${when(r.startedAt)}`,
      ),
    ),
    runLines(r),
    r.result ? el("p", {}, el("b", {}, "Result: "), r.result) : null,
    r.error ? el("p", { class: "small bad-text" }, friendlyError(r.error)) : null,
    live
      ? el(
          "div",
          { class: "row" },
          el(
            "button",
            {
              class: "ink",
              onclick: async () => {
                try {
                  await api(`/blocs/runs/${live.id}/stop`, { method: "POST" });
                  toast("Stopping…");
                } catch (err) {
                  toast(err.message, true);
                }
              },
            },
            "Stop",
          ),
          S.pending.length ? el("a", { class: "btn primary", href: "#needs" }, "It's asking you something") : null,
        )
      : null,
  );
}

function blocWriter() {
  const hasText = B.text.trim().length > 0;
  let mode = hasText && B.name ? "change" : "new";
  const wish = el("textarea", {
    maxlength: 3000,
    dir: "auto",
    rows: 3,
    placeholder: "e.g. Every Monday at 9, find used PS5 offers in Rabat under 3000 MAD and tell me the 3 best",
  });
  const seg = hasText
    ? el(
        "div",
        { class: "seg" },
        [
          ["new", "Write a new bloc"],
          ["change", "Change this bloc"],
        ].map(([k, label]) =>
          el(
            "button",
            {
              type: "button",
              class: mode === k ? "on" : "",
              onclick: (e) => {
                mode = k;
                seg.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b === e.currentTarget));
                wish.placeholder =
                  k === "change"
                    ? "e.g. Also ask me before running the skill, and run it every weekday at 8"
                    : "e.g. Every Monday at 9, find used PS5 offers in Rabat and tell me the 3 best";
              },
            },
            label,
          ),
        ),
      )
    : null;
  const go = el("button", { class: "primary", disabled: !S.aiReady }, "Write it");
  go.addEventListener("click", async () => {
    if (wish.value.trim().length < 3) return toast("Say what the bloc should do.", true);
    go.disabled = true;
    go.textContent = S.settings?.ai?.provider === "local" ? "Writing… (a local model can take a minute)" : "Writing…";
    try {
      const r = await api("/blocs/write", {
        method: "POST",
        body: { description: wish.value, current: mode === "change" ? B.text : null },
      });
      Object.assign(B, { text: r.text, check: r.check, note: r.note });
      const ta = $("blocText");
      ta.value = r.text;
      ta.dispatchEvent(new Event("input"));
      ta.scrollIntoView({ behavior: "smooth", block: "center" });
      $("blocNote").textContent = `${r.note ? `${S.aiName}: ${r.note} ` : ""}It's in the editor, not saved: read it, then Save.`;
    } catch (err) {
      toast(err.message, true);
    }
    go.disabled = !S.aiReady;
    go.textContent = "Write it";
  });
  return el(
    "div",
    { class: "stack", style: "gap:12px" },
    seg,
    wish,
    el("div", { class: "row" }, go),
    el("p", { id: "blocNote", class: "small" }, B.note || ""),
    S.aiReady
      ? el(
          "p",
          { class: "muted small" },
          `${S.aiName} writes it from your words and your skills' names. Nothing runs until you press Run.`,
        )
      : connectAiNote("to have blocs written for you (a local model works too)"),
  );
}

function blocHelp() {
  return el(
    "div",
    { class: "stack", style: "gap:12px" },
    el(
      "p",
      { class: "small" },
      'One thing per line, in plain words. Text goes in "quotes", and {name} puts a value in. A line ending with “:” holds the indented lines under it.',
    ),
    el("pre", { class: "code ref", dir: "ltr" }, B.reference || "Loading…"),
    el(
      "p",
      { class: "muted small" },
      "Safety: a skill's risky steps and every “ask me” wait for you. Made pages open sandboxed without internet; made extensions are files for you to read, never installed for you.",
    ),
  );
}

function madeList() {
  if (!B.made.length) return el("p", { class: "empty" }, "Pages, extensions and files made by “make …” lines show up here.");
  return el(
    "ul",
    { class: "runs" },
    B.made
      .slice(0, 20)
      .map((m) =>
        el(
          "li",
          {},
          el("span", { class: "chip" }, m.kind),
          el(
            "div",
            { class: "min0" },
            m.url ? el("a", { class: "title", href: m.url, target: "_blank", rel: "noopener" }, `${m.id} ↗`) : el("b", {}, m.id),
            el(
              "div",
              { class: "muted small mono clamp-2" },
              m.kind === "extension" ? `${m.folder} (Chrome → Extensions → Load unpacked, after reading it)` : m.folder,
            ),
          ),
          el("span"),
        ),
      ),
  );
}

function blocRunsList() {
  const mine = B.runs.filter((r) => !B.name || r.bloc === B.name);
  if (!mine.length) return el("p", { class: "empty" }, B.name ? "This bloc hasn't run yet." : "No bloc has run yet.");
  return el(
    "div",
    { class: "stack", style: "gap:10px" },
    el(
      "ul",
      { class: "runs" },
      mine.slice(0, 15).map((r) =>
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
            ),
            runLines(r),
            r.result ? el("p", { class: "small" }, el("b", {}, "Result: "), r.result) : null,
          ),
          el(
            "button",
            {
              class: "link",
              "aria-label": "Delete",
              onclick: async () => {
                try {
                  await api(`/blocs/runs/${encodeURIComponent(r.file)}`, { method: "DELETE" });
                  await loadBlocExtras();
                  $("blocPanel").replaceWith(blocPanel());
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
    B.name
      ? el(
          "button",
          {
            class: "link danger",
            style: "align-self:flex-start",
            onclick: () =>
              confirmDialog(`Clear the runs of “${B.name}”?`, "Only the run logs go. The bloc stays.", "Clear", async () => {
                const r = await api("/blocs/runs/clear", { method: "POST", body: { bloc: B.name } });
                toast(`Removed ${plural(r.removed, "run")}.`);
                await loadBlocExtras();
                $("blocPanel").replaceWith(blocPanel());
              }),
          },
          "Clear these runs",
        )
      : null,
  );
}

// ------------------------------------------------------------------ the side column

function blocList() {
  return el(
    "div",
    { class: "card", id: "blocList" },
    el("h2", {}, "Your blocs"),
    S.blocs.length
      ? el(
          "ul",
          { class: "bloc-list" },
          S.blocs.map((b) =>
            el(
              "li",
              {},
              el(
                "a",
                { class: b.name === B.name ? "on" : "", href: `#blocs/${b.name}` },
                el("span", { class: `dot ${b.ok ? (b.cron ? "on" : "") : "bad"}` }),
                el(
                  "span",
                  { class: "min0" },
                  el("span", { class: "title clamp-1" }, b.title),
                  el(
                    "span",
                    { class: "muted small clamp-1" },
                    !b.ok
                      ? "needs a fix"
                      : b.cron
                        ? b.nextRun
                          ? `next ${nextText(b.nextRun)}`
                          : b.when
                        : b.lastRun
                          ? `${b.lastRun.status} ${when(b.lastRun.startedAt)}`
                          : b.name,
                  ),
                ),
              ),
            ),
          ),
        )
      : el("p", { class: "empty" }, "None yet. Start from an example below."),
  );
}

function blocExamples() {
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "Start from an example"),
    el(
      "ul",
      { class: "bloc-list" },
      BLOC_EXAMPLES.map(([label, text, code]) =>
        el(
          "li",
          {},
          el(
            "button",
            {
              type: "button",
              class: "example",
              onclick: () => {
                const load = () => openBlocDraft(code);
                if (blocDirty() && B.text.trim())
                  confirmDialog(
                    `Load “${label}”?`,
                    "What's in the editor isn't saved and will be replaced.",
                    "Load example",
                    load,
                  );
                else load();
              },
            },
            el("span", { class: "title" }, label),
            el("span", { class: "muted small" }, text),
          ),
        ),
      ),
    ),
  );
}
