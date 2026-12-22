// Where Walaa is, and the access token to use when it has accounts (Settings → Your access
// tokens). Both are kept in this browser only; without them: http://localhost:4317, no token.
const DEFAULT_SERVER = "http://localhost:4317";
async function connection() {
  const { server, token } = await chrome.storage.local.get(["server", "token"]);
  return { server: (server || DEFAULT_SERVER).replace(/\/+$/, ""), token: token || "" };
}
async function walaa(path, options = {}) {
  const { server, token } = await connection();
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  return fetch(server + path, { ...options, headers });
}

const $ = (id) => document.getElementById(id);
const send = (msg) => chrome.runtime.sendMessage(msg);
let pending = null;

function show(session) {
  $("idle").hidden = !!session;
  $("recording").hidden = !session;
  if (session) {
    $("recInfo").textContent = `Watching ${session.allowedHosts.join(", ")} · ${session.steps.length} steps`;
  }
}

function message(text) {
  $("msg").hidden = !text;
  $("msg").textContent = text || "";
}

// "Read this page for Walaa": runs in the page only when you press the button, and
// takes what you can see (text, links). Typed values in fields are not part of it.
function readThisPage() {
  const picture = (a) => {
    const img = a.querySelector("img");
    return img ? img.currentSrc || img.src || img.dataset.src || "" : "";
  };
  const links = [...document.querySelectorAll("a[href]")].slice(0, 1500).map((a) => ({
    text: (a.innerText || a.getAttribute("aria-label") || a.title || "").trim().slice(0, 300),
    url: a.href,
    image: picture(a).slice(0, 2000),
  }));
  const og = document.querySelector('meta[property="og:image"]');
  return {
    url: location.href,
    title: document.title,
    text: (document.body ? document.body.innerText : "").slice(0, 150000),
    links,
    image: og ? og.content.slice(0, 2000) : "",
  };
}

async function readPage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const btn = $("readPage");
  btn.disabled = true;
  btn.textContent = "Reading…";
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readThisPage });
    const res = await walaa("/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error("Walaa asks for sign-in: paste an access token under “Connection” below");
    if (!res.ok) throw new Error(data.detail || `Walaa answered ${res.status}`);
    message(`Walaa has this page ✓ (${data.links} links).\nOpen Walaa → Find for me and press “Find in this page”.`);
    btn.textContent = "Read again";
  } catch (err) {
    message(
      err.message.includes("Failed to fetch")
        ? "Couldn't reach Walaa. Start it with: python -m walaa server"
        : `Couldn't read this page: ${err.message}`,
    );
    btn.textContent = "Read this page for Walaa";
  }
  btn.disabled = false;
}

$("readPage").addEventListener("click", readPage);

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { server, token } = await connection();
  $("server").value = server === DEFAULT_SERVER ? "" : server;
  $("token").placeholder = token ? `saved (…${token.slice(-4)})` : "wla_… (only if Walaa asks for sign-in)";
  const readable = /^https?:/.test(tab?.url || "") && !(tab.url || "").startsWith(server);
  $("readPage").disabled = !readable;
  if (!readable) $("readHint").textContent = "Open a web page first (a Google search, a shop…), then press this.";
  try {
    const url = new URL(tab.url);
    if (url.protocol.startsWith("http")) $("hosts").value = url.host;
  } catch {}
  const { session } = await send({ kind: "walaa-status" });
  show(session);
  if (!session) await usePlan();
}

// If you started "Teach a new task" in the dashboard, fill in what you wrote there.
async function usePlan() {
  try {
    const res = await walaa("/teach");
    const plan = res.ok ? await res.json() : null;
    if (!plan || !plan.task) return;
    if (!$("task").value) $("task").value = plan.task;
    if (plan.sites && plan.sites.length) $("hosts").value = plan.sites.join(", ");
    $("planHint").hidden = false;
    $("planHint").textContent = "Filled in from the Walaa dashboard.";
  } catch {
    // server not running: type it yourself
  }
}

$("start").addEventListener("click", async () => {
  const allowedHosts = $("hosts")
    .value.split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!allowedHosts.length) return message("Add at least one site, like docs.google.com");
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const startUrl = tab?.url?.startsWith("http") ? tab.url : null;
  const { session } = await send({ kind: "walaa-start", task: $("task").value.trim(), allowedHosts, startUrl });
  message("");
  show(session);
});

$("stop").addEventListener("click", async () => {
  const res = await send({ kind: "walaa-stop" });
  if (res.ok) {
    show(null);
    message(`Saved ${res.saved.steps} steps.\nNext, in VS Code's terminal:\npython -m walaa skill ${res.saved.file}`);
  } else {
    message(res.error);
    if (res.recording) {
      pending = res.recording;
      $("download").hidden = false;
    }
  }
});

$("download").addEventListener("click", () => {
  if (!pending) return;
  const blob = new Blob([JSON.stringify(pending, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `walaa-${pending.id}.json`;
  a.click();
});

$("discard").addEventListener("click", async () => {
  await send({ kind: "walaa-discard" });
  $("download").hidden = true;
  message("");
  show(null);
});

init();

// Connection: Walaa's address (a server, or this computer) and an access token.
$("saveConnection").addEventListener("click", async () => {
  const server = $("server").value.trim().replace(/\/+$/, "");
  if (server && !/^https?:\/\/[^\s/]+$/.test(server)) return message("The address looks like https://walaa.example.com");
  const token = $("token").value.trim();
  if (token && !token.startsWith("wla_")) return message("An access token starts with wla_");
  await chrome.storage.local.set({ server: server || DEFAULT_SERVER, ...(token ? { token } : {}) });
  $("token").value = "";
  try {
    const res = await walaa("/auth/me");
    const me = res.ok ? await res.json() : null;
    message(
      !me
        ? "Saved, but Walaa didn't answer at that address."
        : me.user
          ? `Connected as ${me.user.name} (${me.user.role}).`
          : me.signInNeeded
            ? "Saved. Walaa still asks for sign-in: check the token."
            : "Saved. Walaa doesn't need a token here.",
    );
  } catch {
    message("Saved, but Walaa didn't answer at that address.");
  }
});
$("forgetToken").addEventListener("click", async () => {
  await chrome.storage.local.remove("token");
  $("token").placeholder = "wla_… (only if Walaa asks for sign-in)";
  message("The token is forgotten.");
});
