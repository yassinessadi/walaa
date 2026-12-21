// ================================================================== SETTINGS

VIEWS.settings = {
  live: false,
  viewing: null,
  render() {
    const box = el("div", { class: "stack" }, el("p", { class: "muted" }, "Loading…"));
    api("/settings")
      .then((st) => {
        S.settings = st;
        this.viewing = this.viewing || st.ai.provider;
        fill(box, settingsView(st));
      })
      .catch((err) => box.replaceChildren(el("p", { class: "empty" }, err.message)));
    return [el("h1", {}, "Settings"), box];
  },
  async refresh() {
    // While waiting for the phone to pair, notice when it does.
    const tg = S.settings && S.settings.telegram;
    if (!tg || !tg.connected || tg.paired) return;
    const st = await api("/settings").catch(() => null);
    if (st && $("tgCard") && !st.telegram.paired && (st.telegram.problem !== tg.problem || st.telegram.webhook !== tg.webhook)) {
      S.settings = st;
      $("tgCard").replaceWith(telegramCard(st.telegram));
    }
    if (st && st.telegram.paired && $("tgCard")) {
      S.settings = st;
      $("tgCard").replaceWith(telegramCard(st.telegram));
      toast(`Paired with ${st.telegram.chatName} ✓`);
    }
  },
};

function settingsView(st) {
  return [
    el(
      "div",
      { class: "grid-2" },
      el("div", { class: "stack" }, aiCard(st.ai), privacyCard()),
      el(
        "div",
        { class: "stack" },
        appearanceCard(),
        telegramCard(st.telegram),
        desktopCard(st.claudeDesktop),
        toolsCard(),
        signInCard(),
        trashCard(),
      ),
    ),
  ];
}

// Deleted skills, blocs, searches, pages and recordings wait here for a week.
const TRASH_KIND = { skill: "Skill", bloc: "Bloc", search: "Search", searches: "Searches", page: "Page", recording: "Recording" };

// The tools Walaa can use (YouTube, web, browser, spreadsheets…), whether each is ready,
// and how to use it in a bloc.
function toolsCard() {
  const card = el(
    "div",
    { class: "card", id: "toolsCard" },
    el("div", { class: "card-head" }, el("h2", {}, "Tools")),
    el("p", { class: "muted small" }, "Loading…"),
  );
  api("/tools")
    .then(({ tools }) =>
      fill(
        card,
        el("div", { class: "card-head" }, el("h2", {}, "Tools")),
        el(
          "p",
          { class: "muted small" },
          "What blocs, the agent and Telegram can use. In a bloc: use tool <tool>.<action> with name = value -> result.",
        ),
        el(
          "ul",
          { class: "tools" },
          tools.map((t) =>
            el(
              "li",
              {},
              el(
                "div",
                { class: "row" },
                el("strong", {}, t.title),
                el("span", { class: `chip ${t.ready ? "green" : "amber"}` }, t.ready ? "Ready" : "Not ready"),
              ),
              el("div", { class: "muted small" }, t.about),
              t.ready ? null : el("div", { class: "small" }, `→ ${t.why}`),
              t.key ? toolKey(t) : null,
              el(
                "ul",
                { class: "small" },
                t.actions.map((a) =>
                  el(
                    "li",
                    {},
                    el("code", { class: "mono" }, `${t.name}.${a.name}`),
                    ` ${a.about}`,
                    a.risky ? el("span", { class: "chip amber" }, "asks you first") : null,
                    el("div", { class: "muted mono small" }, a.example),
                  ),
                ),
              ),
            ),
          ),
        ),
      ),
    )
    .catch((err) => fill(card, el("p", { class: "bad-text small" }, err.message)));
  return card;
}

// A tool's own key (like TMDB's): saved in the vault, never shown again (only its last 4 characters).
function toolKey(t) {
  const redraw = () => $("toolsCard") && $("toolsCard").replaceWith(toolsCard());
  if (t.key.set)
    return el(
      "div",
      { class: "row small" },
      el("span", { class: "chip green" }, `${t.key.label}: saved ${t.key.hint ? `(…${t.key.hint})` : ""}`),
      el(
        "button",
        {
          class: "link danger",
          onclick: async () => {
            try {
              await api(`/tools/${encodeURIComponent(t.name)}/key`, { method: "DELETE" });
              redraw();
            } catch (err) {
              toast(err.message, true);
            }
          },
        },
        "Remove",
      ),
    );
  const input = el("input", { type: "password", placeholder: t.key.label, "aria-label": t.key.label, autocomplete: "off" });
  return el(
    "form",
    {
      class: "row small",
      onsubmit: async (e) => {
        e.preventDefault();
        try {
          await api(`/tools/${encodeURIComponent(t.name)}/key`, { method: "PUT", body: { value: input.value.trim() } });
          toast("Saved.");
          redraw();
        } catch (err) {
          toast(err.message, true);
        }
      },
    },
    input,
    el("button", { class: "primary", type: "submit" }, "Save key"),
    t.key.help ? el("a", { href: t.key.help, target: "_blank", rel: "noopener", class: "link" }, "Get a free key") : null,
  );
}

// Sign in to a site once, yourself, in Walaa's own browser: skills then run signed in.
function signInCard() {
  const url = el("input", { type: "url", placeholder: "https://mail.google.com", "aria-label": "Site to sign in to" });
  return el(
    "div",
    { class: "card" },
    el("div", { class: "card-head" }, el("h2", {}, "Sign in to a site")),
    el(
      "p",
      { class: "muted small" },
      "Skills run in Walaa's own browser. Sign in there once and they stay signed in. You type your password yourself: " +
        "Walaa never sees it or keeps it. Close the window when you're done.",
    ),
    el(
      "form",
      {
        class: "row",
        onsubmit: (e) => {
          e.preventDefault();
          if (url.value.trim()) signIn(url.value.trim());
        },
      },
      url,
      el("button", { class: "primary", type: "submit" }, "Open Walaa's browser"),
    ),
  );
}

function trashCard() {
  const card = el(
    "div",
    { class: "card", id: "trashCard" },
    el("div", { class: "card-head" }, el("h2", {}, "Trash")),
    el("p", { class: "muted small" }, "Loading…"),
  );
  const redraw = () => $("trashCard") && $("trashCard").replaceWith(trashCard());
  api("/trash")
    .then(({ items, days }) => {
      const head = el(
        "div",
        { class: "card-head" },
        el("h2", {}, "Trash"),
        items.length
          ? el(
              "button",
              {
                class: "link danger",
                onclick: () =>
                  confirmDialog(
                    `Delete ${plural(items.length, "item")} for good?`,
                    "They can't be brought back after this.",
                    "Delete for good",
                    async () => {
                      try {
                        await api("/trash/empty", { method: "POST" });
                        redraw();
                      } catch (err) {
                        toast(err.message, true);
                      }
                    },
                  ),
              },
              "Empty trash",
            )
          : null,
      );
      fill(
        card,
        head,
        el("p", { class: "muted small" }, `What you delete waits here for ${days} days, then goes for good.`),
        items.length
          ? el(
              "ul",
              { class: "runs" },
              items.slice(0, 30).map((i) =>
                el(
                  "li",
                  {},
                  el("span", { class: "chip" }, TRASH_KIND[i.kind] || i.kind),
                  el(
                    "div",
                    { class: "min0" },
                    el("div", { class: "title clamp-1", dir: "auto" }, i.label),
                    el("div", { class: "muted small" }, when(i.at)),
                  ),
                  el(
                    "button",
                    {
                      class: "ghost",
                      onclick: async () => {
                        try {
                          await api(`/trash/${i.id}/restore`, { method: "POST" });
                          toast(`${TRASH_KIND[i.kind] || "Item"} “${i.label}” is back.`);
                          await pollSlow();
                          redraw();
                        } catch (err) {
                          toast(err.message, true);
                        }
                      },
                    },
                    "Restore",
                  ),
                ),
              ),
            )
          : el("p", { class: "empty" }, "Nothing deleted lately."),
      );
    })
    .catch((err) => fill(card, el("p", { class: "empty" }, err.message)));
  return card;
}

// Light / dark: kept in this browser only (see theme.js).
function appearanceCard() {
  const seg = el(
    "div",
    { class: "seg", role: "group", "aria-label": "Appearance" },
    Object.entries(THEMES).map(([k, label]) =>
      el(
        "button",
        {
          type: "button",
          class: themeChoice() === k ? "on" : "",
          onclick: () => {
            setTheme(k);
            $("lookCard").replaceWith(appearanceCard());
          },
        },
        label,
      ),
    ),
  );
  return el(
    "div",
    { class: "card", id: "lookCard" },
    el("div", { class: "card-head" }, el("h2", {}, "Appearance"), seg),
    el(
      "p",
      { class: "muted small" },
      "Auto follows Windows' light or dark setting. The moon button at the bottom of the menu switches too.",
    ),
  );
}

async function saveSettings(path, body, method = "PUT") {
  const out = await api(path, { method, body });
  S.settings = await api("/settings");
  await pollSlow();
  return out;
}

function aiCard(ai) {
  const p = VIEWS.settings.viewing;
  const info = ai.providers[p];
  const active = ai.provider === p;
  const seg = el(
    "div",
    { class: "seg", role: "group", "aria-label": "AI provider" },
    Object.entries(ai.providers).map(([key, v]) =>
      el(
        "button",
        {
          type: "button",
          class: key === p ? "on" : "",
          onclick: () => {
            VIEWS.settings.viewing = key;
            $("aiCard").replaceWith(aiCard(S.settings.ai));
          },
        },
        v.label,
        ai.provider === key ? " ●" : "",
      ),
    ),
  );
  if (p === "local") return localCard(ai, info, active, seg);

  const keyInput = el("input", {
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: `Paste your ${info.label} API key`,
    "aria-label": `${info.label} API key`,
  });
  const saveKey = el("button", { class: "primary", type: "submit" }, info.key.set ? "Replace key" : "Save key");
  const keyForm = el("form", { class: "row" }, el("div", { style: "flex:1;min-width:220px" }, keyInput), saveKey);
  keyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!keyInput.value.trim()) return;
    saveKey.disabled = true;
    try {
      await saveSettings(`/settings/keys/${p}`, { value: keyInput.value });
      keyInput.value = "";
      if (!active) await saveSettings("/settings/ai", { provider: p });
      toast(`${info.label} key saved and encrypted.`);
      $("aiCard").replaceWith(aiCard(S.settings.ai));
    } catch (err) {
      toast(err.message, true);
      saveKey.disabled = false;
    }
  });

  const model = el("input", { value: info.model, maxlength: 80, "aria-label": "Model", class: "mono" });
  const use = el("button", { class: active ? "" : "primary" }, active ? "Save model" : `Use ${info.label}`);
  use.addEventListener("click", async () => {
    try {
      await saveSettings("/settings/ai", { provider: p, model: model.value });
      toast(active ? "Model saved." : `Walaa now uses ${info.label}.`);
      $("aiCard").replaceWith(aiCard(S.settings.ai));
    } catch (err) {
      toast(err.message, true);
    }
  });
  const test = el("button", { disabled: !(active && info.key.set) }, "Test connection");
  test.addEventListener("click", async () => {
    test.disabled = true;
    test.textContent = "Testing…";
    try {
      const r = await api("/settings/ai/test", { method: "POST" });
      toast(
        r.asked
          ? `It works ✓ You asked for ${r.asked}; ${r.model} answered (the AI company chose it).`
          : `It works ✓ (${r.model})`,
      );
    } catch (err) {
      toast(err.message, true);
    }
    test.disabled = false;
    test.textContent = "Test connection";
  });

  const keyLine = info.key.set
    ? el(
        "span",
        { class: "chip green" },
        info.key.source === ".env" ? "Key from .env" : `Key saved · ends in …${info.key.hint || "••••"}`,
      )
    : el("span", { class: "chip" }, "No key yet");
  return el(
    "div",
    { class: "card", id: "aiCard" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "AI"),
      active ? el("span", { class: "chip violet" }, `Walaa uses ${info.label}`) : null,
    ),
    el(
      "p",
      { class: "muted small" },
      "Used to name things in new skills, understand tasks you describe, edit skills in words, and Find for me. Only the parts listed under “What leaves this computer” are sent.",
    ),
    seg,
    el("div", { class: "row" }, el("b", {}, `${info.label} by ${info.maker}`), keyLine),
    keyForm,
    el(
      "div",
      { class: "row" },
      el("a", { class: "link", href: info.keysUrl, target: "_blank", rel: "noopener noreferrer" }, `Get a ${info.label} key ↗`),
      info.key.source === "dashboard"
        ? el(
            "button",
            {
              class: "link danger",
              onclick: () =>
                confirmDialog(
                  `Remove the ${info.label} key?`,
                  "Walaa will stop using it. You can paste it again later.",
                  "Remove key",
                  async () => {
                    try {
                      await saveSettings(`/settings/keys/${p}`, null, "DELETE");
                      $("aiCard").replaceWith(aiCard(S.settings.ai));
                      toast("Key removed.");
                    } catch (err) {
                      toast(err.message, true);
                    }
                  },
                ),
            },
            "Remove key",
          )
        : null,
    ),
    el("label", {}, "Model", model),
    el("p", { class: "muted small" }, `Default: ${info.defaultModel}. Change it only if you know the exact model name.`),
    el("div", { class: "row" }, use, test),
    el(
      "p",
      { class: "muted small" },
      ai.encrypted
        ? "🔒 Keys are encrypted with your Windows account and are never shown again, not even here."
        : "Keys are stored on this computer, readable only by your user account.",
    ),
    p !== "claude"
      ? el(
          "p",
          { class: "muted small" },
          `${info.label} works for everything, but Walaa was tuned on Claude; check its first results.`,
        )
      : null,
  );
}

// A model running on this computer (Ollama, LM Studio, or any OpenAI-compatible server). No key, no internet.
function localCard(ai, info, active, seg) {
  const url = el("input", {
    value: ai.localUrl,
    maxlength: 300,
    class: "mono",
    spellcheck: "false",
    "aria-label": "Server address",
  });
  const listId = "localModels";
  const model = el("input", {
    value: info.model,
    maxlength: 120,
    class: "mono",
    spellcheck: "false",
    list: listId,
    placeholder: "e.g. llama3.1:8b",
    "aria-label": "Model",
  });
  const options = el("datalist", { id: listId });
  const found = el("div", { class: "chips" });

  const detect = el("button", { type: "button" }, "Find my models");
  detect.addEventListener("click", async () => {
    detect.disabled = true;
    detect.textContent = "Looking…";
    try {
      // The address is saved first, so the server asks the right place.
      await saveSettings("/settings/ai", { provider: S.settings.ai.provider, localUrl: url.value });
      const { models } = await api("/settings/local-models");
      fill(
        options,
        models.map((m) => el("option", { value: m })),
      );
      fill(
        found,
        models.length
          ? models.map((m) =>
              el(
                "button",
                {
                  type: "button",
                  class: `chip${m === model.value ? " violet" : ""}`,
                  onclick: () => {
                    model.value = m;
                    found.querySelectorAll(".chip").forEach((c) => c.classList.toggle("violet", c.textContent === m));
                  },
                },
                m,
              ),
            )
          : [
              el(
                "span",
                { class: "small" },
                "The server is running but has no models yet. In a terminal: ",
                el("code", {}, "ollama pull llama3.1:8b"),
              ),
            ],
      );
      if (models.length === 1 && !model.value) model.value = models[0];
    } catch (err) {
      found.replaceChildren(el("span", { class: "small bad-text" }, err.message));
    }
    detect.disabled = false;
    detect.textContent = "Find my models";
  });

  const use = el("button", { class: active ? "" : "primary" }, active ? "Save" : "Use the local model");
  use.addEventListener("click", async () => {
    if (!model.value.trim()) {
      toast("Choose a model first: press “Find my models”.", true);
      return;
    }
    try {
      await saveSettings("/settings/ai", { provider: "local", model: model.value, localUrl: url.value });
      toast(active ? "Saved." : "Walaa now uses your local model.");
      $("aiCard").replaceWith(aiCard(S.settings.ai));
    } catch (err) {
      toast(err.message, true);
    }
  });
  const test = el("button", { disabled: !(active && info.model) }, "Test connection");
  test.addEventListener("click", async () => {
    test.disabled = true;
    test.textContent = "Testing… (a first answer can take a minute)";
    try {
      const r = await api("/settings/ai/test", { method: "POST" });
      toast(
        r.asked
          ? `It works ✓ You asked for ${r.asked}; ${r.model} answered (the AI company chose it).`
          : `It works ✓ (${r.model})`,
      );
    } catch (err) {
      toast(err.message, true);
    }
    test.disabled = false;
    test.textContent = "Test connection";
  });

  const keyInput = el("input", {
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: "Only if your server asks for one",
    "aria-label": "Local server key",
  });
  const keyForm = el(
    "form",
    { class: "row" },
    el("div", { style: "flex:1;min-width:200px" }, keyInput),
    el("button", { type: "submit" }, "Save key"),
  );
  keyForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!keyInput.value.trim()) return;
    try {
      await saveSettings("/settings/keys/local", { value: keyInput.value });
      toast("Key saved and encrypted.");
      $("aiCard").replaceWith(aiCard(S.settings.ai));
    } catch (err) {
      toast(err.message, true);
    }
  });

  return el(
    "div",
    { class: "card", id: "aiCard" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "AI"),
      active ? el("span", { class: "chip violet" }, "Walaa uses your local model") : null,
    ),
    el(
      "p",
      { class: "muted small" },
      "Used to name things in new skills, understand tasks you describe, edit skills in words and run lang-bloc.",
    ),
    seg,
    el(
      "div",
      { class: "row" },
      el("b", {}, "A model on your own computer"),
      el(
        "span",
        { class: "chip green" },
        ai.localSearch ? "Free · only web searches leave this computer" : "Free · nothing leaves this computer",
      ),
    ),
    el(
      "ol",
      { class: "howto small" },
      el(
        "li",
        {},
        "Install ",
        el("a", { href: "https://ollama.com/download", target: "_blank", rel: "noopener noreferrer" }, "Ollama ↗"),
        " (or ",
        el("a", { href: "https://lmstudio.ai", target: "_blank", rel: "noopener noreferrer" }, "LM Studio ↗"),
        " and start its server).",
      ),
      el(
        "li",
        {},
        "Get a model, in a terminal: ",
        el("code", {}, "ollama pull qwen2.5:3b"),
        " (good with Arabic; ",
        el("code", {}, "qwen2.5:1.5b"),
        " is faster, ",
        el("code", {}, "qwen2.5:7b"),
        " smarter).",
      ),
      el("li", {}, "Press “Find my models”, pick one, then “Use the local model”."),
    ),
    el("label", {}, "Server address", url),
    el(
      "p",
      { class: "muted small" },
      "Ollama: ",
      el("code", {}, "http://localhost:11434/v1"),
      " · LM Studio: ",
      el("code", {}, "http://localhost:1234/v1"),
    ),
    ai.localIsThisComputer
      ? null
      : el(
          "p",
          { class: "small warn-text" },
          "⚠ This address is another computer: what Walaa asks the model goes there over your network.",
        ),
    el("div", { class: "row" }, detect),
    found,
    el("label", {}, "Model", model, options),
    el("div", { class: "row" }, use, test),
    el(
      "p",
      { class: "muted small" },
      "Small models (1–3B) answer in seconds on a laptop but make more mistakes; 7B is better and slower. Check a local model's first results.",
    ),
    localSearchBox(ai),
    el(
      "details",
      {},
      el("summary", { class: "small" }, "My server needs a key"),
      el("p", { class: "muted small" }, "Most don't. If yours does, it's encrypted like the others."),
      keyForm,
      info.key.set
        ? el(
            "button",
            {
              class: "link danger",
              onclick: async () => {
                await saveSettings("/settings/keys/local", null, "DELETE");
                $("aiCard").replaceWith(aiCard(S.settings.ai));
                toast("Key removed.");
              },
            },
            "Remove key",
          )
        : null,
    ),
  );
}

// Off by default. When on, Walaa asks a search engine that allows programmatic use, reads
// the top pages in a fresh hidden browser, and gives them to the local model as data.
function localSearchBox(ai) {
  const st = ai.search;
  const redraw = () => $("aiCard").replaceWith(aiCard(S.settings.ai));
  const save = async (body, msg) => {
    try {
      await saveSettings("/settings/ai", { provider: S.settings.ai.provider, ...body });
      if (msg) toast(msg);
      redraw();
    } catch (err) {
      toast(err.message, true);
      redraw();
    }
  };
  const on = el("input", { type: "checkbox", checked: ai.localSearch, "aria-label": "Let the local model search the web" });
  on.addEventListener("change", () =>
    save({ localSearch: on.checked }, on.checked ? "Web search is on for the local model." : "Web search is off."),
  );

  const engine = st.engine;
  const seg = el(
    "div",
    { class: "seg", role: "group", "aria-label": "Search engine" },
    [
      ["searxng", "SearXNG (yours)"],
      ["brave", "Brave Search API"],
    ].map(([k, label]) =>
      el("button", { type: "button", class: engine === k ? "on" : "", onclick: () => save({ searchEngine: k }) }, label),
    ),
  );

  let setup = null;
  if (engine === "searxng") {
    const url = el("input", {
      value: st.searxngUrl,
      class: "mono",
      spellcheck: "false",
      maxlength: 300,
      "aria-label": "SearXNG address",
    });
    setup = el(
      "div",
      { class: "stack" },
      el(
        "p",
        { class: "muted small" },
        "A free search engine you run yourself, e.g. with Docker: ",
        el("code", {}, "docker run -d -p 8888:8080 searxng/searxng"),
        ". In its settings.yml add ",
        el("code", {}, "json"),
        " under ",
        el("code", {}, "search → formats"),
        ", then restart it.",
      ),
      el(
        "div",
        { class: "row" },
        el("div", { class: "grow min0" }, url),
        el("button", { type: "button", onclick: () => save({ searxngUrl: url.value }, "Address saved.") }, "Save address"),
      ),
    );
  } else if (engine === "brave") {
    const key = el("input", {
      type: "password",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "Paste your Brave Search API key",
      "aria-label": "Brave Search API key",
    });
    const form = el(
      "form",
      { class: "row" },
      el("div", { class: "grow min0" }, key),
      el("button", { type: "submit" }, st.braveKey.set ? "Replace key" : "Save key"),
    );
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (!key.value.trim()) return;
      try {
        await saveSettings("/settings/search-key", { value: key.value });
        toast("Key saved and encrypted.");
        redraw();
      } catch (err) {
        toast(err.message, true);
      }
    });
    setup = el(
      "div",
      { class: "stack" },
      el(
        "p",
        { class: "muted small" },
        "Brave's official search API, with a free monthly allowance. ",
        el("a", { href: "https://brave.com/search/api/", target: "_blank", rel: "noopener noreferrer" }, "Get a key ↗"),
      ),
      el(
        "div",
        { class: "row" },
        st.braveKey.set
          ? el("span", { class: "chip green" }, `Key saved · ends in …${st.braveKey.hint || "••••"}`)
          : el("span", { class: "chip" }, "No key yet"),
        st.braveKey.set
          ? el(
              "button",
              {
                type: "button",
                class: "link danger",
                onclick: async () => {
                  try {
                    await saveSettings("/settings/search-key", null, "DELETE");
                    toast("Key removed.");
                    redraw();
                  } catch (err) {
                    toast(err.message, true);
                  }
                },
              },
              "Remove key",
            )
          : null,
      ),
      form,
    );
  }

  return el(
    "details",
    { class: "fold", open: ai.localSearch },
    el(
      "summary",
      {},
      el("b", {}, "Search the web for Find for me"),
      el(
        "span",
        { class: `chip${ai.localSearch && st.ready ? " green" : ""}` },
        !ai.localSearch ? "Off" : st.ready ? "On" : "Needs setup",
      ),
    ),
    el(
      "div",
      { class: "stack fold-body" },
      el(
        "div",
        { class: "row" },
        el("label", { class: "switch" }, on, el("span")),
        el("span", { class: "small" }, "Let the local model search the web"),
      ),
      el(
        "p",
        { class: "muted small" },
        "Your search words go to the engine you choose, and Walaa opens the top few pages in a fresh hidden browser with no cookies or sign-ins. Nothing else of yours is sent. The model may only use links Walaa found.",
      ),
      ai.localSearch ? seg : null,
      ai.localSearch ? setup : null,
      ai.localSearch && !engine ? el("p", { class: "small warn-text" }, "Choose a search engine to finish.") : null,
    ),
  );
}

function telegramCard(tg) {
  const card = el(
    "div",
    { class: "card", id: "tgCard" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Telegram"),
      tg.paired
        ? el("span", { class: "chip green" }, `Paired with ${tg.chatName}`)
        : tg.connected
          ? el("span", { class: "chip amber" }, "Waiting for your phone")
          : null,
    ),
  );

  if (!tg.connected) {
    const token = el("input", {
      type: "password",
      autocomplete: "off",
      spellcheck: "false",
      placeholder: "123456789:AAH…",
      "aria-label": "Bot token",
    });
    const go = el("button", { class: "primary", type: "submit" }, "Connect bot");
    const form = el("form", { class: "row" }, el("div", { style: "flex:1;min-width:220px" }, token), go);
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      go.disabled = true;
      go.textContent = "Checking…";
      try {
        await saveSettings("/settings/telegram", { value: token.value });
        card.replaceWith(telegramCard(S.settings.telegram));
      } catch (err) {
        toast(err.message, true);
        go.disabled = false;
        go.textContent = "Connect bot";
      }
    });
    add(
      card,
      el("p", { class: "muted small" }, "Run skills, approve steps and find things from your phone, with your own private bot."),
      el(
        "ol",
        { class: "howto" },
        el(
          "li",
          {},
          "In Telegram, open ",
          el("a", { href: "https://t.me/BotFather", target: "_blank", rel: "noopener noreferrer" }, "@BotFather"),
          ", send ",
          el("code", {}, "/newbot"),
          " and choose a name.",
        ),
        el("li", {}, "Copy the token it gives you."),
        el("li", {}, "Paste it here. It's encrypted like your AI keys."),
      ),
      form,
      el(
        "p",
        { class: "muted small" },
        "Messages with your bot pass through Telegram's servers: step descriptions and the values a step will use. Never passwords or codes.",
      ),
    );
    return card;
  }

  add(card, telegramProblem(tg, card));

  if (!tg.paired) {
    add(
      card,
      el("p", {}, `Bot @${tg.botName} is connected. Now pair your phone (only that Telegram account will be able to use it):`),
      tg.pairCode
        ? [
            el(
              "a",
              {
                class: "btn primary",
                href: tg.pairLink,
                target: "_blank",
                rel: "noopener noreferrer",
                style: "align-self:flex-start",
              },
              "Open in Telegram ↗",
            ),
            el("p", { class: "small" }, `Or send this code to @${tg.botName}: `, el("span", { class: "bigcode" }, tg.pairCode)),
            el("p", { class: "muted small" }, `The code works until ${hhmm(tg.pairExpires)}, for 5 tries.`),
          ]
        : el("p", { class: "muted small" }, "The pairing code expired."),
      el(
        "div",
        { class: "row" },
        el("button", { onclick: () => newCode(card) }, "New code"),
        el("button", { class: "link danger", onclick: () => disconnectBot(card) }, "Disconnect bot"),
      ),
    );
    return card;
  }

  add(
    card,
    el("p", {}, `Talk to @${tg.botName} in Telegram. Try:`),
    el(
      "ul",
      { class: "small" },
      el("li", {}, el("code", {}, "/skills"), " – your skills, with Run buttons"),
      el("li", {}, el("code", {}, "/find used iPhone 13 under 4000 MAD Casablanca")),
      el("li", {}, el("code", {}, "/schedule find-anime weekdays 09:00")),
      el("li", {}, el("code", {}, "/teach every Monday I email unpaid invoices")),
      el("li", {}, el("code", {}, "/blocs"), " – your blocs, with Run buttons; ", el("code", {}, "/bloc price-watch item=PS5")),
      el("li", {}, "When a step needs your OK, you get Approve / Skip / Stop buttons."),
    ),
    el(
      "p",
      { class: "muted small" },
      "Runs started from Telegram happen in the background on this computer, and Telegram tells you how they went. The Walaa server has to be running.",
    ),
    el(
      "div",
      { class: "row" },
      el(
        "button",
        {
          onclick: () =>
            confirmDialog(
              "Pair another phone?",
              "The current phone stops working with the bot until it pairs again.",
              "Make a new code",
              () => newCode(card),
            ),
        },
        "Pair another phone",
      ),
      el("button", { class: "link danger", onclick: () => disconnectBot(card) }, "Disconnect bot"),
    ),
  );
  return card;
}

// Why messages may not arrive: another service holds the bot through a webhook, or another program polls it.
function telegramProblem(tg, card) {
  if (tg.webhook || tg.problem === "webhook") {
    const fix = el("button", { class: "primary" }, "Use this bot only for Walaa");
    fix.addEventListener("click", () =>
      confirmDialog(
        "Use this bot only for Walaa?",
        `The bot is now linked to ${tg.webhook || "another service"}. Walaa will unlink it, and that service will stop getting this bot's messages. If you still need it there, make a new bot for Walaa with @BotFather instead.`,
        "Unlink and use for Walaa",
        async () => {
          try {
            await saveSettings("/settings/telegram/take-over", null, "POST");
            $("tgCard").replaceWith(telegramCard(S.settings.telegram));
            toast("Done. Send the code to your bot again.");
          } catch (err) {
            toast(err.message, true);
          }
        },
      ),
    );
    return el(
      "div",
      { class: "warn" },
      el("b", {}, "⚠ Your messages don't reach Walaa"),
      el(
        "p",
        { class: "small" },
        "This bot is linked to another service",
        tg.webhook ? [" (", el("code", {}, tg.webhook), ")"] : null,
        " through a webhook. While that link is on, Telegram sends the bot's messages there, so Walaa never sees your pairing code or commands.",
      ),
      el(
        "div",
        { class: "row" },
        fix,
        el(
          "a",
          { class: "btn ghost", href: "https://t.me/BotFather", target: "_blank", rel: "noopener noreferrer" },
          "Make a new bot instead ↗",
        ),
      ),
    );
  }
  if (tg.problem === "other-copy") {
    return el(
      "div",
      { class: "warn" },
      el("b", {}, "⚠ Another program is reading this bot"),
      el(
        "p",
        { class: "small" },
        "Maybe a second Walaa is running, on this or another computer. Close it, or give Walaa its own bot.",
      ),
    );
  }
  if (tg.connected && !tg.running) {
    return el("p", { class: "small warn-text" }, "The bot isn't listening right now. Restart the Walaa server.");
  }
  return null;
}

async function newCode(card) {
  try {
    await saveSettings("/settings/telegram/pair", null, "POST");
    card.replaceWith(telegramCard(S.settings.telegram));
  } catch (err) {
    toast(err.message, true);
  }
}

function disconnectBot(card) {
  confirmDialog(
    "Disconnect the Telegram bot?",
    "Walaa forgets the token and your phone. The bot stays in your Telegram; delete it with @BotFather if you like.",
    "Disconnect",
    async () => {
      try {
        await saveSettings("/settings/telegram", null, "DELETE");
        $("tgCard").replaceWith(telegramCard(S.settings.telegram));
        toast("Telegram disconnected.");
      } catch (err) {
        toast(err.message, true);
      }
    },
  );
}

function desktopCard(cd) {
  const card = el(
    "div",
    { class: "card", id: "cdCard" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Claude Desktop"),
      cd.connected ? el("span", { class: "chip green" }, "Connected") : null,
    ),
    el(
      "p",
      { class: "muted small" },
      "Chat with Claude Desktop to manage Walaa on your Claude plan, no API key: “run find-anime with naruto”, “what's waiting for me?”, “find a used PS5 in Rabat and save it to Walaa”. Claude can run and schedule skills, but it can never approve a step: only you can, here or in Telegram.",
    ),
  );
  if (!cd.installed) {
    add(
      card,
      el(
        "p",
        { class: "small" },
        "Claude Desktop doesn't seem to be installed. ",
        el("a", { href: "https://claude.ai/download", target: "_blank", rel: "noopener noreferrer" }, "Download it ↗"),
        ", open it once, then come back.",
      ),
    );
  }
  const btn = el(
    "button",
    { class: cd.connected ? "link danger" : "primary" },
    cd.connected ? "Remove from Claude Desktop" : "Add Walaa to Claude Desktop",
  );
  btn.addEventListener("click", async () => {
    btn.disabled = true;
    try {
      await saveSettings("/settings/claude-desktop", null, cd.connected ? "DELETE" : "POST");
      $("cdCard").replaceWith(desktopCard(S.settings.claudeDesktop));
      toast(cd.connected ? "Removed. Restart Claude Desktop." : "Added. Now quit and reopen Claude Desktop.");
    } catch (err) {
      toast(err.message, true);
      btn.disabled = false;
    }
  });
  add(
    card,
    el("div", { class: "row" }, btn),
    cd.connected
      ? el(
          "ol",
          { class: "howto small" },
          el("li", {}, "Quit Claude Desktop completely (right-click its tray icon → Quit), then open it again."),
          el("li", {}, "Keep the Walaa server running (python -m walaa server)."),
          el("li", {}, "In a chat, Walaa's tools appear under the tools (connectors) menu. Claude asks you before using them."),
        )
      : null,
    el(
      "details",
      {},
      el("summary", { class: "small" }, "Show the settings it adds"),
      el("pre", { class: "code" }, JSON.stringify(cd.snippet, null, 2)),
    ),
  );
  return card;
}

function privacyCard() {
  return el(
    "div",
    { class: "card" },
    el("h2", {}, "What leaves this computer"),
    el(
      "ul",
      { class: "small stack", style: "gap:8px;padding-inline-start:18px;margin:0" },
      el(
        "li",
        {},
        el("b", {}, "Nothing"),
        ", unless you connect something on this page. Recordings, skills, runs and keys stay here.",
      ),
      el(
        "li",
        {},
        el("b", {}, "To the AI you choose: "),
        "the cleaned steps of a skill when you make or edit it (no passwords, no web addresses' query parts), a task you describe, and what you type in Find for me.",
      ),
      el(
        "li",
        {},
        el("b", {}, "From your blocs: "),
        "the text of their “ask ai”, “find”, “agent” and “make” lines goes to the AI you chose. With a local model on this computer, nothing leaves.",
      ),
      el(
        "li",
        {},
        el("b", {}, "To Telegram: "),
        "the messages with your bot, including step descriptions and the values a step will use.",
      ),
      el("li", {}, el("b", {}, "To Claude Desktop: "), "what you ask there, and what Walaa's tools answer."),
    ),
    el("p", { class: "muted small" }, "Passwords, card numbers and codes are never recorded, so they can't be sent anywhere."),
  );
}
