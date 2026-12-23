// The extension's new tab: Walaa search, a full search page on your own search engine (Settings
// → AI in Walaa: SearXNG or Brave), through your Walaa. Tabs, more pages, time and language,
// suggestions while you type, "did you mean", a knowledge panel, quick answers and, when you
// ask, an answer by the AI of Walaa's Settings with numbered sources. The Google button opens
// Google in this tab as if you typed it there; Walaa never reads Google's pages.
const DEFAULT_SERVER = "http://localhost:4317";
const $ = (id) => document.getElementById(id);
const state = { q: "", tab: "all", time: "", lang: "", page: 1, hits: [], more: false, active: -1, view: null };

async function connection() {
  const { server, token } = await chrome.storage.local.get(["server", "token"]);
  return { server: (server || DEFAULT_SERVER).replace(/\/+$/, ""), token: token || "" };
}

async function walaa(path, body) {
  const { server, token } = await connection();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  if (body) headers["Content-Type"] = "application/json";
  let res;
  try {
    res = await fetch(`${server}${path}`, {
      method: body ? "POST" : "GET",
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error("Walaa isn't running: start it (start.bat), or use the Google button.");
  }
  if (res.status === 401) throw new Error("Walaa asks for sign-in: paste an access token under “Connection” in the Walaa popup");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Walaa answered ${res.status}`);
  return data;
}

const hostOf = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const web = (u) => (/^https?:\/\//i.test(u || "") ? u : "");
const pic = (u) => (/^https:\/\//i.test(u || "") ? u : "");

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "dataset") Object.assign(n.dataset, v);
    else if (k in n) n[k] = v;
    else n.setAttribute(k, v);
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) n.append(k);
  return n;
}
const img = (src, extra = {}) =>
  src
    ? el("img", { src, alt: "", loading: "lazy", referrerPolicy: "no-referrer", onerror: (e) => e.target.remove(), ...extra })
    : null;

function note(text, error = false) {
  $("note").className = error ? "note error" : "note";
  $("note").textContent = text;
}

// ---------------------------------------------------------------- results

function webHit(r) {
  return el(
    "li",
    { className: "web" },
    el(
      "div",
      { style: "flex:1;min-width:0" },
      el(
        "div",
        { className: "site" },
        el("span", { className: "letter", textContent: (r.host || "?").slice(0, 1) }),
        el(
          "div",
          {},
          el("div", { textContent: r.source || r.host }),
          el("div", { className: "path", textContent: r.url.replace(/^https?:\/\//, "") }),
        ),
      ),
      el("a", { className: "t", href: r.url, rel: "noopener noreferrer", textContent: r.title, dir: "auto" }),
      el("p", { dir: "auto" }, r.date ? el("b", { textContent: `${r.date.slice(0, 10)} — ` }) : null, r.snippet || ""),
    ),
    img(pic(r.image)),
  );
}

function picHit(r, i) {
  const src = pic(r.thumb) || pic(r.image);
  if (!src) return null;
  return el(
    "li",
    { tabIndex: 0, onclick: () => openView(r), onkeydown: (e) => e.key === "Enter" && openView(r), dataset: { i: String(i) } },
    el("img", {
      src,
      alt: r.title,
      loading: "lazy",
      referrerPolicy: "no-referrer",
      onerror: (e) => e.target.closest("li").remove(),
    }),
    el("div", { className: "cap", textContent: `${r.title} · ${r.host}`, dir: "auto" }),
  );
}

function vidHit(r) {
  return el(
    "li",
    {},
    el(
      "a",
      { href: r.url, rel: "noopener noreferrer" },
      el(
        "div",
        { className: "thumb" },
        img(pic(r.image)),
        r.duration ? el("span", { className: "dur", textContent: r.duration }) : null,
      ),
      el(
        "div",
        { className: "txt", dir: "auto" },
        r.title,
        el("small", { textContent: `${r.source || r.host}${r.date ? ` · ${r.date.slice(0, 10)}` : ""}` }),
      ),
    ),
  );
}

function showHits(fresh) {
  const list = $("results");
  list.className = state.tab === "images" ? "pics" : state.tab === "videos" ? "vids" : "";
  fresh.forEach((r, k) => {
    const i = state.hits.length - fresh.length + k;
    const li = state.tab === "images" ? picHit(r, i) : state.tab === "videos" ? vidHit(r) : webHit(r);
    if (li) list.append(li);
  });
  $("more").hidden = !state.more;
}

function showPanel(page) {
  const side = $("side");
  side.replaceChildren();
  const box = page.infobox;
  if (state.tab === "all" && box) {
    const facts = el("dl");
    for (const f of box.facts) facts.append(el("dt", { textContent: f.label }), el("dd", { textContent: f.value, dir: "auto" }));
    const links = el("div", { className: "chips" });
    for (const l of box.links)
      links.append(el("a", { className: "chip", href: l.url, rel: "noopener noreferrer", textContent: l.label }));
    side.append(
      el(
        "div",
        { className: "card panel" },
        img(pic(box.image)),
        el("h2", { textContent: box.title, dir: "auto" }),
        box.text
          ? el(
              "p",
              { dir: "auto", style: "margin:0;font-size:14px" },
              box.text,
              " ",
              box.url ? el("a", { href: box.url, rel: "noopener noreferrer", textContent: "more" }) : null,
            )
          : null,
        box.facts.length ? facts : null,
        box.links.length ? links : null,
      ),
    );
  }
  if (state.tab === "all")
    for (const a of page.answers || [])
      side.append(
        el(
          "div",
          { className: "card" },
          el("p", { textContent: a.text, dir: "auto", style: "margin:0" }),
          a.url ? el("a", { href: a.url, rel: "noopener noreferrer", textContent: hostOf(a.url) }) : null,
        ),
      );
  $("layout").className = side.childElementCount && state.tab !== "images" ? "layout" : "layout wide";
}

function showExtras(page) {
  $("fix").hidden = !page.correction;
  $("fix").replaceChildren();
  if (page.correction)
    $("fix").append(
      "Did you mean ",
      el("a", {
        href: "#",
        textContent: page.correction,
        onclick: (e) => (e.preventDefault(), go({ q: page.correction })),
        style: "font-weight:700;font-style:italic",
      }),
      "?",
    );
  $("related").replaceChildren();
  for (const s of state.tab === "images" ? [] : page.suggestions || [])
    $("related").append(el("button", { type: "button", textContent: `🔎 ${s}`, onclick: () => go({ q: s }) }));
  $("relatedBox").hidden = !$("related").childElementCount;
}

// ---------------------------------------------------------------- search

function go(next) {
  Object.assign(state, next);
  const p = new URLSearchParams({ q: state.q });
  if (state.tab !== "all") p.set("tab", state.tab);
  if (state.time) p.set("time", state.time);
  if (state.lang) p.set("lang", state.lang);
  history.replaceState(null, "", `?${p}`);
  void search();
}

async function search() {
  const q = state.q.trim();
  if (!q) return;
  hideSuggest();
  $("q").value = q;
  $("main").classList.add("has");
  document.title = `${q} · Walaa search`;
  for (const b of document.querySelectorAll(".tab")) b.setAttribute("aria-pressed", String(b.dataset.tab === state.tab));
  $("time").value = state.time;
  $("lang").value = state.lang;
  $("time").disabled = state.tab === "images";
  Object.assign(state, { page: 1, hits: [], more: false, active: -1 });
  $("results").replaceChildren(
    ...Array.from({ length: 6 }, () =>
      el("li", {}, el("div", { className: "skel", style: "width:30%" }), el("div", { className: "skel", style: "width:80%" })),
    ),
  );
  $("more").hidden = true;
  $("ai").hidden = true;
  $("side").replaceChildren();
  $("fix").hidden = true;
  $("relatedBox").hidden = true;
  note("Searching…");
  try {
    const p = new URLSearchParams({ q, tab: state.tab, page: "1", time: state.time, lang: state.lang });
    const page = await walaa(`/search/web?${p}`);
    if (page.query !== state.q.trim() || page.tab !== state.tab) return; // an older search
    $("results").replaceChildren();
    Object.assign(state, { hits: page.results, more: page.more, page: page.page });
    showHits(page.results);
    showPanel(page);
    showExtras(page);
    if (!page.results.length) {
      const down = (page.unresponsive || []).map((u) => `${u.engine} (${u.why.toLowerCase()})`).join(", ");
      note(
        down
          ? `Nothing found. Some engines of your SearXNG didn't answer: ${down}. Try again later, or turn on more engines in SearXNG's settings.`
          : `Nothing found for “${q}”. Try other words, another tab or any time.`,
      );
    } else
      note(
        page.fallback?.length
          ? `Your SearXNG's own web engines gave nothing, so Walaa asked ${page.fallback.join(", ")} · safe search on`
          : `Results from your search engine (${page.engine === "brave" ? "Brave" : "SearXNG"}) · safe search on`,
      );
    if (state.tab === "all" && page.results.length) {
      $("ai").hidden = false;
      $("ai").classList.remove("done");
      $("ask").hidden = false;
      $("aiBody").replaceChildren(
        el("p", {
          className: "note",
          style: "text-align:start;margin:6px 0 0",
          textContent: "The AI of Walaa's Settings reads the first results and pages, and answers with numbered sources.",
        }),
      );
      if ($("always").checked) void answer();
    }
  } catch (e) {
    $("results").replaceChildren();
    note(String(e.message || e), true);
  }
}

async function more() {
  $("more").disabled = true;
  try {
    const p = new URLSearchParams({
      q: state.q,
      tab: state.tab,
      page: String(state.page + 1),
      time: state.time,
      lang: state.lang,
    });
    const page = await walaa(`/search/web?${p}`);
    const seen = new Set(state.hits.map((h) => h.url + (h.image || "")));
    const fresh = page.results.filter((h) => !seen.has(h.url + (h.image || "")));
    state.hits.push(...fresh);
    Object.assign(state, { page: page.page, more: page.more && fresh.length > 0 });
    showHits(fresh);
  } catch (e) {
    note(String(e.message || e), true);
  } finally {
    $("more").disabled = false;
  }
}

async function answer() {
  const q = state.q;
  $("ask").hidden = true;
  $("aiBody").replaceChildren(
    el("p", {
      className: "note",
      style: "text-align:start;margin:6px 0 0",
      textContent: "Reading the first pages and writing an answer…",
    }),
    el("div", { className: "skel", style: "width:95%" }),
    el("div", { className: "skel", style: "width:85%" }),
    el("div", { className: "skel", style: "width:55%" }),
  );
  try {
    const got = await walaa("/search/answer", {
      q,
      read: true,
      results: state.hits.slice(0, 16).map(({ title, url, snippet }) => ({ title, url, snippet })),
    });
    if (q !== state.q) return;
    const by = new Map(got.sources.map((s) => [s.n, s]));
    const p = el("p", { className: "answer", dir: "auto" });
    for (const part of got.answer.split(/(\[\d{1,2}\])/g)) {
      const m = part.match(/^\[(\d{1,2})\]$/);
      const s = m && by.get(Number(m[1]));
      p.append(
        s ? el("sup", {}, el("a", { href: s.url, rel: "noopener noreferrer", title: s.title, textContent: String(s.n) })) : part,
      );
    }
    const chips = el("div", { className: "chips" });
    for (const s of got.sources)
      chips.append(
        el("a", { className: "chip", href: s.url, rel: "noopener noreferrer", textContent: `${s.n} · ${s.title.slice(0, 40)}` }),
      );
    $("aiBody").replaceChildren(p, chips);
    $("ai").classList.add("done");
  } catch (e) {
    $("aiBody").replaceChildren(el("p", { className: "error", textContent: String(e.message || e) }));
    $("ask").hidden = false;
  }
}

// ---------------------------------------------------------------- suggestions while you type

let suggestTimer = 0;
let suggestAt = -1;
function hideSuggest() {
  $("suggest").hidden = true;
  $("q").setAttribute("aria-expanded", "false");
  suggestAt = -1;
}
$("q").addEventListener("input", () => {
  window.clearTimeout(suggestTimer);
  const t = $("q").value.trim();
  if (t.length < 2) return hideSuggest();
  suggestTimer = window.setTimeout(async () => {
    let list = [];
    try {
      list = await walaa(`/search/suggest?${new URLSearchParams({ q: t })}`);
    } catch {
      /* suggestions are a help, never an error */
    }
    if ($("q").value.trim() !== t || !list.length) return hideSuggest();
    $("suggest").replaceChildren(
      ...list.map((s) =>
        el("li", { role: "option", textContent: s, dir: "auto", onmousedown: (e) => (e.preventDefault(), go({ q: s })) }),
      ),
    );
    $("suggest").hidden = false;
    $("q").setAttribute("aria-expanded", "true");
    suggestAt = -1;
  }, 180);
});
$("q").addEventListener("keydown", (e) => {
  const items = [...$("suggest").children];
  if ($("suggest").hidden || !items.length) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    suggestAt = (suggestAt + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    items.forEach((li, i) => li.setAttribute("aria-selected", String(i === suggestAt)));
    $("q").value = items[suggestAt].textContent;
  } else if (e.key === "Escape") hideSuggest();
});
$("q").addEventListener("blur", () => window.setTimeout(hideSuggest, 100));

// ---------------------------------------------------------------- a picture, big

async function openView(r) {
  state.view = r;
  $("viewImg").src = pic(r.image) || pic(r.thumb);
  $("viewTitle").textContent = r.title;
  $("viewHost").textContent = r.source || r.host;
  $("viewVisit").href = web(r.url);
  $("viewSimilar").hidden = !pic(r.image);
  $("view").showModal();
}
$("viewClose").addEventListener("click", () => $("view").close());
$("view").addEventListener("click", (e) => e.target === $("view") && $("view").close());
$("viewSimilar").addEventListener("click", async () => {
  const { server } = await connection();
  location.href = `${server}/app/find?by=picture&url=${encodeURIComponent(state.view?.image || "")}`;
});

// ---------------------------------------------------------------- keys and buttons

document.addEventListener("keydown", (e) => {
  const typing = e.target.closest?.("input, select, textarea");
  if (e.key === "/" && !typing) {
    e.preventDefault();
    $("q").focus();
    $("q").select();
    return;
  }
  if (typing || $("view").open || !state.hits.length) return;
  const items = [...$("results").children];
  if (e.key === "ArrowDown" || e.key === "j" || e.key === "ArrowUp" || e.key === "k") {
    e.preventDefault();
    const down = e.key === "ArrowDown" || e.key === "j";
    state.active = Math.max(0, Math.min(items.length - 1, state.active + (down ? 1 : -1)));
    items.forEach((li, i) => li.classList.toggle("on", i === state.active));
    items[state.active]?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  } else if (e.key === "Enter" && state.active >= 0) {
    const li = items[state.active];
    if (state.tab === "images") li?.click();
    else li?.querySelector("a")?.click();
  }
});

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  go({ q: $("q").value });
});
for (const b of document.querySelectorAll(".tab")) b.addEventListener("click", () => go({ tab: b.dataset.tab }));
$("time").addEventListener("change", () => go({ time: $("time").value }));
$("lang").addEventListener("change", () => go({ lang: $("lang").value }));
$("more").addEventListener("click", () => void more());
$("ask").addEventListener("click", () => void answer());
$("home").addEventListener("click", () => {
  history.replaceState(null, "", location.pathname);
  location.reload();
});
$("google").addEventListener("click", () => {
  const q = $("q").value.trim();
  const base = state.tab === "images" ? "https://www.google.com/search?tbm=isch&q=" : "https://www.google.com/search?q=";
  location.href = q ? base + encodeURIComponent(q) : "https://www.google.com/";
});
$("byPicture").addEventListener("click", async () => {
  const { server } = await connection();
  location.href = `${server}/app/find?by=picture`;
});
chrome.storage.local.get("answerAlways").then(({ answerAlways }) => ($("always").checked = !!answerAlways));
$("always").addEventListener("change", () => chrome.storage.local.set({ answerAlways: $("always").checked }));

const start = new URLSearchParams(location.search);
const tab0 = start.get("tab") || (start.get("kind") === "images" ? "images" : "all");
Object.assign(state, {
  tab: ["all", "images", "news", "videos"].includes(tab0) ? tab0 : "all",
  time: start.get("time") || "",
  lang: start.get("lang") || "",
});
if (start.get("q")) go({ q: start.get("q") });
