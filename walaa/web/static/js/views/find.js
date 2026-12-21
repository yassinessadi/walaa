// ================================================================== FIND FOR ME
// One search box for anything: things to buy, places, videos, articles, services.
// Results show as a grid or a list, and can be exported, repeated by a bloc, or deleted.

const FIND_VIEW_KEY = "walaa-find-view";
const FIND_EXAMPLES = [
  "Coffee shops with wifi in Maarif, Casablanca",
  "Used iPhone 13 under 3500 DH",
  "How to change a car tire (video)",
  "Pharmacy near Agdal, Rabat",
];
const KIND_ICON = { product: "🛍", place: "📍", video: "▶", article: "📰", service: "🛠", person: "👤", other: "🔗" };
const KIND_TITLE = { product: "Products", place: "Places", video: "Videos", person: "Public figure", other: "Results" };

S.pages = [];
const pagesSig = (list) => list.map((p) => p.id).join(",");

VIEWS.find = {
  live: false,
  render(id) {
    const results = el("div", { class: "stack", id: "findResults" });
    if (id) {
      api(`/finds/${encodeURIComponent(id)}`)
        .then((f) => {
          S.findResult = f;
          fill(results, findResults(f));
          const box = $("findFormBox");
          if (box && !box.contains(document.activeElement)) box.replaceChildren(findForm());
        })
        .catch((err) => results.replaceChildren(el("p", { class: "empty" }, err.message)));
    } else if (!S.findBusy) {
      S.findResult = null;
    } else {
      results.replaceChildren(searching());
    }
    return [
      el("div", { class: "page-head" }, el("h1", {}, "Find anything")),
      el(
        "div",
        { class: "find-layout" },
        el("div", { class: "stack min0" }, el("div", { id: "findFormBox" }, findForm()), results),
        el("div", { class: "stack" }, givenPagesCard(), pastFinds()),
      ),
    ];
  },
  // A page sent from the extension shows up here without reloading.
  async refresh() {
    const list = await api("/pages").catch(() => null);
    if (!list || pagesSig(list) === pagesSig(S.pages)) return;
    const fresh = list.length && (!S.pages.length || list[0].id !== S.pages[0].id) && S.pagesLoaded;
    S.pages = list;
    S.pagesLoaded = true;
    if ($("pagesCard")) $("pagesCard").replaceWith(givenPagesCard());
    if (fresh) toast(`Walaa has “${list[0].title}”. Press “Find in this page”.`);
  },
};

// ------------------------------------------------------------------ the search box

function findForm() {
  // A search proposed by Ask Walaa fills the form once.
  const f = (S.findResult && S.findResult.request) || S.findDraft || {};
  S.findDraft = null;
  const query = el("input", {
    name: "query",
    value: f.query || "",
    placeholder: "What are you looking for? A phone, a café, a video, a plumber…",
    maxlength: 300,
    required: true,
    dir: "auto",
    "aria-label": "What are you looking for?",
  });
  const go = el(
    "button",
    { class: "primary", type: "submit", disabled: !S.canSearch || S.findBusy },
    S.findBusy ? "Searching…" : "Search",
  );
  const more = el(
    "details",
    { class: "fold find-more", open: !!(f.budget || f.location || f.needs) },
    el("summary", { class: "small" }, "More options"),
    el(
      "div",
      { class: "fields" },
      el(
        "label",
        {},
        "Where",
        el("input", { name: "location", value: f.location || "", placeholder: "e.g. Casablanca", maxlength: 120 }),
      ),
      el(
        "label",
        {},
        "Budget",
        el("input", { name: "budget", value: f.budget || "", placeholder: "e.g. under 4000 DH", maxlength: 80 }),
      ),
      el(
        "label",
        {},
        "Sort by",
        el(
          "select",
          { name: "sort" },
          ["best fit", "lowest price", "best rated", "closest"].map((s) =>
            el("option", { value: s, selected: s === (f.sort || "best fit") }, s),
          ),
        ),
      ),
    ),
    el(
      "label",
      {},
      "What matters to you",
      el(
        "textarea",
        { name: "needs", maxlength: 500, rows: 2, placeholder: "e.g. open late, good reviews, delivery, original box…" },
        f.needs || "",
      ),
    ),
  );

  const form = el(
    "form",
    { class: "card find-box", id: "findForm" },
    el("div", { class: "find-bar" }, query, go),
    el(
      "div",
      { class: "chips" },
      FIND_EXAMPLES.map((t) =>
        el(
          "button",
          {
            type: "button",
            class: "chip",
            onclick: () => {
              query.value = t;
              if (S.canSearch) form.requestSubmit();
              else query.focus();
            },
          },
          t,
        ),
      ),
    ),
    more,
    findHint(query),
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    runFind(findWish());
  });
  return form;
}

// What will happen, and the other way: search yourself and give Walaa the page.
function findHint(query) {
  const google = el(
    "button",
    {
      type: "button",
      class: "link",
      onclick: () => {
        const q = query.value.trim();
        if (!q) {
          toast("Write what you're looking for first.", true);
          query.focus();
          return;
        }
        window.open(`https://www.google.com/search?q=${encodeURIComponent(q)}`, "_blank", "noopener");
      },
    },
    "search Google yourself ↗",
  );
  const yourself = [" Or ", google, ", then in Chrome click the Walaa extension → “Read this page for Walaa”."];
  if (!S.aiReady)
    return el(
      "p",
      { class: "muted small" },
      el("a", { href: "#settings" }, "Connect an AI in Settings"),
      " to search.",
      ...yourself,
    );
  if (!S.canSearch)
    return el(
      "p",
      { class: "muted small" },
      "Your local model needs web search for the Search button (",
      el("a", { href: "#settings" }, "Settings → AI → Local"),
      ").",
      ...yourself,
    );
  return el(
    "p",
    { class: "muted small" },
    S.aiLocal
      ? "Your words go to the search engine you chose; your local model reads the results."
      : `Only what you type here is sent to ${S.aiName}.`,
    ...yourself,
  );
}

function findWish(page) {
  const f = $("findForm");
  const v = (n) => (f && f.elements[n] ? f.elements[n].value : "");
  const body = {
    query: v("query"),
    budget: v("budget"),
    location: v("location"),
    needs: v("needs"),
    sort: v("sort") || "best fit",
  };
  if (page) {
    body.page = page.id;
    if (body.query.trim().length < 2) body.query = page.title.slice(0, 300);
  }
  return body;
}

async function runFind(body) {
  if (S.findBusy) return;
  S.findBusy = true;
  document.querySelectorAll("#findForm button[type=submit], .page-find").forEach((b) => {
    b.disabled = true;
  });
  $("findResults").replaceChildren(searching(!!body.page));
  try {
    const found = await api("/finds", { method: "POST", body });
    S.findBusy = false;
    S.findResult = found;
    await pollSlow();
    window.location.hash === `#find/${found.id}` ? route() : (window.location.hash = `#find/${found.id}`);
  } catch (err) {
    S.findBusy = false;
    toast(friendlyError(err.message), true);
    if (current.name === "find") route();
  }
}

function searching(onPage = false) {
  return el(
    "div",
    { class: "card searching" },
    el("span", { class: "orb busy", style: "width:36px;height:36px" }),
    el(
      "div",
      {},
      el("b", {}, onPage ? "Reading your page…" : "Searching…"),
      el(
        "p",
        { class: "muted small" },
        onPage
          ? "Picking what fits from the page you gave me."
          : S.aiLocal
            ? "Your local model is reading the results: this can take a minute."
            : "This can take a minute.",
      ),
    ),
  );
}

// ------------------------------------------------------------------ results

function money(r) {
  if (r.price == null) return r.price_text || "";
  return `${Number(r.price).toLocaleString()}${r.currency ? ` ${r.currency}` : ""}`;
}

function findView() {
  return localStorage.getItem(FIND_VIEW_KEY) === "list" ? "list" : "grid";
}

function sortedResults(f) {
  let items = [...(f.results || [])];
  const by = (f.request && f.request.sort) || "best fit";
  if (by === "lowest price") items.sort((a, b) => (a.price ?? Infinity) - (b.price ?? Infinity));
  if (by === "best rated") items.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
  const best = items.find((r) => r.url === f.bestPick);
  return best ? [best, ...items.filter((r) => r !== best)] : items;
}

function findResults(f) {
  const items = sortedResults(f);
  const view = findView();
  const prices = items.map((r) => r.price).filter((p) => typeof p === "number");
  const anyPrice = prices.length > 0;
  const setView = (v) => {
    localStorage.setItem(FIND_VIEW_KEY, v);
    fill($("findResults"), findResults(f));
  };

  const reviewBtn =
    items.length && !f.verdict && S.aiReady
      ? el(
          "button",
          {
            type: "button",
            title: "Compares the results using only what was found",
            onclick: async (e) => {
              e.target.disabled = true;
              e.target.textContent = "Reviewing…";
              try {
                const out = await api(`/finds/${f.id}/review`, { method: "POST" });
                S.findResult = out;
                fill($("findResults"), findResults(out));
              } catch (err) {
                toast(friendlyError(err.message), true);
                e.target.disabled = false;
                e.target.textContent = "✨ AI review";
              }
            },
          },
          "✨ AI review",
        )
      : null;
  const toolbar = el(
    "div",
    { class: "find-tools" },
    el(
      "div",
      { class: "seg", role: "group", "aria-label": "Show as" },
      el("button", { type: "button", class: view === "grid" ? "on" : "", onclick: () => setView("grid") }, "▦ Grid"),
      el("button", { type: "button", class: view === "list" ? "on" : "", onclick: () => setView("list") }, "☰ List"),
    ),
    el(
      "div",
      { class: "row" },
      reviewBtn,
      items.length
        ? el("button", { type: "button", onclick: () => exportFind(f, "csv"), title: "Opens in Excel" }, "Export CSV")
        : null,
      items.length ? el("button", { type: "button", onclick: () => exportFind(f, "json") }, "JSON") : null,
      el(
        "button",
        { type: "button", onclick: () => repeatAsBloc(f), title: "A bloc that searches again on a schedule and tells you" },
        "Repeat it…",
      ),
      el(
        "button",
        {
          type: "button",
          class: "link danger",
          onclick: () =>
            confirmDialog("Delete this search?", "It goes to the trash (Settings) for 7 days.", "Delete", async () => {
              try {
                await api(`/finds/${f.id}`, { method: "DELETE" });
                await pollSlow();
                S.findResult = null;
                location.hash = "#find";
              } catch (err) {
                toast(err.message, true);
              }
            }),
        },
        "Delete",
      ),
    ),
  );

  return [
    el(
      "div",
      { class: "card stack", style: "gap:10px" },
      el(
        "div",
        { class: "card-head" },
        el("h2", { dir: "auto" }, f.request.query),
        el(
          "span",
          { class: "muted small" },
          f.kind && f.kind !== "other" ? `${KIND_ICON[f.kind] || ""} ${KIND_TITLE[f.kind] || f.kind} · ` : "",
          `${plural(items.length, "result")} · ${when(f.at)}`,
        ),
      ),
      f.summary ? el("p", { dir: "auto" }, f.summary) : null,
      prices.length > 1
        ? el(
            "p",
            { class: "muted small" },
            `Prices from ${Math.min(...prices).toLocaleString()} to ${Math.max(...prices).toLocaleString()}.`,
          )
        : null,
      f.bestPickWhy ? el("p", { class: "small", dir: "auto" }, el("b", {}, "Best pick: "), f.bestPickWhy) : null,
      f.notice ? el("p", { class: "small warn-text" }, f.notice) : null,
      f.verdict ? el("div", { class: "verdict", dir: "auto" }, el("b", {}, "✨ Walaa's review: "), f.verdict) : null,
      toolbar,
    ),
    items.length
      ? el(
          "div",
          { class: view === "grid" ? "result-grid" : "results" },
          items.map((r) => resultCard(r, r.url === f.bestPick, view)),
        )
      : el(
          "div",
          { class: "card" },
          el("p", { class: "muted" }, "Nothing that fits. Try other words, fewer options, or a page you open yourself."),
        ),
    f.tips && f.tips.length
      ? el(
          "details",
          { class: "card fold" },
          el("summary", {}, el("b", {}, "Tips")),
          el(
            "ul",
            {},
            f.tips.map((t) => el("li", { class: "small", dir: "auto" }, t)),
          ),
        )
      : null,
    anyPrice
      ? el(
          "p",
          { class: "muted small" },
          "Prices and stock change quickly: check on the seller's page before paying. Walaa never buys or pays for you.",
        )
      : null,
  ];
}

function resultCard(r, best, view) {
  const url = safeUrl(r.url);
  const pic = r.image && r.image.startsWith("https://") ? r.image : null;
  const kind = r.kind || (r.price != null ? "product" : "other");
  const picture = pic
    ? el("img", {
        class: "result-pic",
        src: pic,
        alt: "",
        loading: "lazy",
        referrerpolicy: "no-referrer",
        onerror: (e) => e.target.replaceWith(el("div", { class: "result-pic none" }, KIND_ICON[kind] || "🔗")),
      })
    : el("div", { class: "result-pic none", "aria-hidden": "true" }, KIND_ICON[kind] || "🔗");
  const price = money(r);
  const meta = el(
    "div",
    { class: "meta" },
    el("span", { class: "chip" }, kind),
    r.location ? el("span", {}, `📍 ${r.location}`) : null,
    r.rating != null
      ? el("span", { class: "stars" }, `★ ${r.rating}${r.reviews != null ? ` (${r.reviews.toLocaleString()})` : ""}`)
      : null,
    r.seller ? el("span", {}, r.seller) : null,
    r.condition ? el("span", {}, r.condition) : null,
    el("span", { class: "mono" }, r.site),
  );
  const text = [r.description, r.fits].filter(Boolean).filter((t, i, a) => a.indexOf(t) === i);
  const mapUrl =
    kind === "place"
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([r.title, r.address || r.location].filter(Boolean).join(" "))}`
      : null;
  const details = el(
    "div",
    { class: "details small" },
    r.address ? el("div", {}, `🏠 ${r.address}`) : null,
    r.hours ? el("div", {}, `🕒 ${r.hours}`) : null,
    r.phone ? el("div", {}, "📞 ", el("a", { href: `tel:${r.phone.replace(/[^\d+]/g, "")}` }, r.phone)) : null,
    r.channel ? el("div", {}, `📺 ${r.channel}`) : null,
    r.duration ? el("div", {}, `⏱ ${r.duration}`) : null,
    kind === "person" ? el("div", { class: "muted" }, "Public information only.") : null,
  );
  const reviewBox =
    r.review || (r.pros && r.pros.length) || (r.cons && r.cons.length)
      ? el(
          "div",
          { class: "review small", dir: "auto" },
          r.review ? el("p", {}, r.review) : null,
          (r.pros || []).map((x) => el("div", { class: "pro" }, `✓ ${x}`)),
          (r.cons || []).map((x) => el("div", { class: "con" }, `✗ ${x}`)),
        )
      : null;
  const actions = el(
    "div",
    { class: "row result-actions" },
    url
      ? el(
          "a",
          { class: "btn ghost small-btn", href: url, target: "_blank", rel: "noopener noreferrer" },
          kind === "video" ? "▶ Watch" : kind === "product" ? "Open offer" : "Open",
        )
      : null,
    mapUrl
      ? el("a", { class: "btn ghost small-btn", href: mapUrl, target: "_blank", rel: "noopener noreferrer" }, "🗺 Map")
      : null,
  );
  const body = el(
    "div",
    { class: "stack min0", style: "gap:6px" },
    best ? el("span", { class: "chip violet", style: "align-self:flex-start" }, "Best pick for you") : null,
    url
      ? el("a", { class: "title clamp-2", href: url, target: "_blank", rel: "noopener noreferrer", dir: "auto" }, r.title)
      : el("b", {}, r.title),
    meta,
    ...text.map((t) => el("p", { class: `small${view === "grid" ? " clamp-2" : ""}`, dir: "auto" }, t)),
    details.childNodes.length ? details : null,
    reviewBox,
    r.notes ? el("p", { class: "small warn-text" }, r.notes) : null,
    r.picked === false ? el("p", { class: "muted small" }, "Also matches on the page") : null,
    actions,
  );
  return el(
    "div",
    { class: `result${best ? " best" : ""}${view === "grid" ? " card-result" : " with-pic"}` },
    picture,
    body,
    price ? el("div", { class: "price" }, price) : el("span"),
  );
}

// ------------------------------------------------------------------ export, repeat

function exportFind(f, type) {
  const items = sortedResults(f);
  const name = `walaa-${(f.request.query || "search").replace(/[^\p{L}\p{N}]+/gu, "-").slice(0, 40)}`;
  let blob;
  if (type === "json") {
    blob = new Blob([JSON.stringify({ query: f.request, at: f.at, summary: f.summary, results: items }, null, 2)], {
      type: "application/json",
    });
  } else {
    const cols = ["title", "kind", "price", "currency", "location", "rating", "reviews", "seller", "description", "url"];
    const cell = (v) => {
      const s = v == null ? "" : String(v);
      return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const rows = [
      cols.join(","),
      ...items.map((r) => cols.map((c) => cell(c === "description" ? r.description || r.fits : r[c])).join(",")),
    ];
    blob = new Blob(["\ufeff" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" }); // BOM: Excel reads Arabic right
  }
  const a = el("a", { href: URL.createObjectURL(blob), download: `${name}.${type}` });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  toast(`Saved ${name}.${type} in your Downloads.`);
}

// A bloc that runs the same search on a schedule: shown in the editor, saved only if you press Save.
function repeatAsBloc(f) {
  const q = String(f.request.query || "")
    .replace(/["{}]/g, "")
    .trim();
  const where = String(f.request.location || "")
    .replace(/["{}]/g, "")
    .trim();
  const what = where ? `${q} in ${where}` : q;
  openBlocDraft(`bloc "Search: ${q.slice(0, 40)}"
about "Searches again every morning and tells me the best result"
when daily at 09:00

find "${what}" -> found
if {found.count} is 0:
  stop "Nothing found today"
tell me "{found.count} results for ${q.slice(0, 60)}. Best: {found.first.title} {found.first.url}"
`);
  toast("Here's a bloc that repeats this search. Change the time if you like, then Save.");
}

// ------------------------------------------------------------------ side column

function givenPagesCard() {
  if (!S.pagesLoaded) VIEWS.find.refresh();
  const host = (u) => {
    try {
      return new URL(u).host.replace(/^www\./, "");
    } catch {
      return u;
    }
  };
  return el(
    "div",
    { class: "card", id: "pagesCard" },
    el("div", { class: "card-head" }, el("h2", {}, "Pages you gave Walaa")),
    S.pages.length
      ? el(
          "div",
          { class: "recs" },
          S.pages.slice(0, 5).map((p, i) =>
            el(
              "div",
              { class: "rec page-rec" },
              el(
                "div",
                { class: "min0" },
                el("div", { class: "title clamp-2" }, p.title),
                el(
                  "div",
                  { class: "muted small" },
                  `${host(p.url)} · ${plural(p.links, "link")} · ${when(new Date(p.at).toISOString())}`,
                ),
                el(
                  "button",
                  {
                    class: `${i === 0 ? "primary " : ""}page-find`,
                    disabled: !S.aiReady || S.findBusy,
                    onclick: () => runFind(findWish(p)),
                  },
                  "Find in this page",
                ),
              ),
              el(
                "button",
                {
                  class: "link",
                  "aria-label": "Delete this page",
                  onclick: async () => {
                    await api(`/pages/${p.id}`, { method: "DELETE" }).catch(() => {});
                    S.pages = S.pages.filter((x) => x.id !== p.id);
                    $("pagesCard").replaceWith(givenPagesCard());
                  },
                },
                "×",
              ),
            ),
          ),
        )
      : el(
          "p",
          { class: "muted small" },
          "None yet. In Chrome, open any page (a Google search, a shop, a map list…), click the Walaa extension → “Read this page for Walaa”. It stays on this computer.",
        ),
    S.pages.length && !S.aiReady ? connectAiNote("to pick results from these pages") : null,
  );
}

function pastFinds() {
  const list = S.finds;
  const filter = el("input", {
    type: "search",
    placeholder: "Filter…",
    "aria-label": "Filter your searches",
    class: "small-input",
  });
  const rows = el("div", { class: "recs" });
  const draw = () => {
    const q = filter.value.trim().toLowerCase();
    const shown = list.filter((f) => !q || String(f.query).toLowerCase().includes(q)).slice(0, 12);
    fill(
      rows,
      shown.map((f) =>
        el(
          "a",
          { class: "rec", style: "grid-template-columns:1fr auto;text-decoration:none", href: `#find/${f.id}` },
          el(
            "div",
            { class: "min0" },
            el("div", { class: "title clamp-1", dir: "auto" }, f.query),
            el("div", { class: "muted small" }, `${plural(f.count, "result")} · ${when(f.at)}`),
          ),
          el(
            "button",
            {
              class: "link",
              "aria-label": "Delete",
              onclick: async (e) => {
                e.preventDefault();
                await api(`/finds/${f.id}`, { method: "DELETE" }).catch(() => {});
                await pollSlow();
                if (current.name === "find") route();
              },
            },
            "×",
          ),
        ),
      ),
    );
  };
  filter.addEventListener("input", draw);
  draw();
  return el(
    "div",
    { class: "card" },
    el(
      "div",
      { class: "card-head" },
      el("h2", {}, "Your searches"),
      list.length
        ? el(
            "button",
            {
              class: "link danger",
              onclick: () =>
                confirmDialog(
                  `Delete all ${list.length} ${list.length === 1 ? "search" : "searches"}?`,
                  "They go to the trash (Settings) for 7 days, where you can bring them back.",
                  "Delete all",
                  async () => {
                    try {
                      await api("/finds/clear", { method: "POST" });
                      await pollSlow();
                      S.findResult = null;
                      location.hash = "#find";
                      route();
                    } catch (err) {
                      toast(err.message, true);
                    }
                  },
                ),
            },
            "Clear all",
          )
        : null,
    ),
    list.length > 6 ? filter : null,
    list.length ? rows : el("p", { class: "muted small" }, "Nothing yet. Your searches are kept here, on this computer."),
  );
}
