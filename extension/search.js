// The extension's new tab: search with your own search engine through Walaa (Settings → AI:
// SearXNG, Brave…), or open Google normally in this tab. Walaa never reads Google's pages.
const DEFAULT_SERVER = "http://localhost:4317";
const $ = (id) => document.getElementById(id);
let kind = "web";

async function connection() {
  const { server, token } = await chrome.storage.local.get(["server", "token"]);
  return { server: (server || DEFAULT_SERVER).replace(/\/+$/, ""), token: token || "" };
}

const hostOf = (u) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};
const safe = (u) => (/^https?:\/\//i.test(u || "") ? u : "");

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  Object.assign(n, props);
  for (const k of kids) if (k) n.append(k);
  return n;
}

function show(results) {
  const list = $("results");
  list.replaceChildren();
  list.className = kind === "images" ? "pics" : "";
  for (const r of results) {
    const url = safe(r.url);
    if (!url) continue;
    const img = safe(r.image) ? el("img", { src: r.image, alt: "", loading: "lazy", referrerPolicy: "no-referrer" }) : null;
    if (kind === "images") {
      list.append(
        el(
          "li",
          {},
          el("a", { href: url, rel: "noopener noreferrer" }, img, el("span", { textContent: r.title || hostOf(url) })),
        ),
      );
    } else {
      const text = el(
        "div",
        {},
        el("div", { className: "host", textContent: hostOf(url) }),
        el("a", { href: url, rel: "noopener noreferrer", textContent: r.title || url, dir: "auto" }),
        r.snippet ? el("p", { textContent: r.snippet, dir: "auto" }) : null,
      );
      list.append(el("li", { className: "web" }, img, text));
    }
  }
}

async function search(q) {
  q = q.trim();
  if (!q) return;
  $("main").classList.add("has");
  document.title = `${q} · Walaa search`;
  history.replaceState(null, "", `?q=${encodeURIComponent(q)}&kind=${kind}`);
  $("note").className = "note";
  $("note").textContent = "Searching…";
  try {
    const { server, token } = await connection();
    const res = await fetch(`${server}/search/web?q=${encodeURIComponent(q)}&kind=${kind}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (res.status === 401)
      throw new Error("Walaa asks for sign-in: paste an access token under “Connection” in the Walaa popup");
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.detail || `Walaa answered ${res.status}`);
    show(body.results || []);
    $("note").textContent = `${(body.results || []).length} results from your search engine`;
  } catch (e) {
    $("results").replaceChildren();
    $("note").className = "note error";
    $("note").textContent =
      e instanceof TypeError ? "Walaa isn't running: start it (start.bat), or use the Google button." : String(e.message || e);
  }
}

function setKind(k) {
  kind = k;
  $("kindWeb").setAttribute("aria-pressed", String(k === "web"));
  $("kindImages").setAttribute("aria-pressed", String(k === "images"));
  if ($("q").value.trim()) void search($("q").value);
}

$("form").addEventListener("submit", (e) => {
  e.preventDefault();
  void search($("q").value);
});
$("google").addEventListener("click", () => {
  const q = $("q").value.trim();
  const base = kind === "images" ? "https://www.google.com/search?tbm=isch&q=" : "https://www.google.com/search?q=";
  location.href = q ? base + encodeURIComponent(q) : "https://www.google.com/";
});
$("kindWeb").addEventListener("click", () => setKind("web"));
$("kindImages").addEventListener("click", () => setKind("images"));
$("byPicture").addEventListener("click", async () => {
  const { server } = await connection();
  location.href = `${server}/app/find?by=picture`;
});

const start = new URLSearchParams(location.search);
if (start.get("kind") === "images") setKind("images");
if (start.get("q")) {
  $("q").value = start.get("q");
  void search(start.get("q"));
}
