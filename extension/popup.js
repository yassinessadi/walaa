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
// Ask the background worker. Chrome stops it when idle and while the extension reloads ("No SW"):
// then wait a moment and ask once more, and say so if it still isn't there.
async function send(msg) {
  for (let tries = 0; ; tries++) {
    try {
      return (await chrome.runtime.sendMessage(msg)) ?? {};
    } catch (err) {
      if (tries >= 1) return { ok: false, error: "The extension is starting again: close this popup and open it once more." };
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}
let pending = null;

// Walaa's policy (what the extension may do, and where), read when the popup opens. Chrome's
// permission prompt must come straight from your click, so the click checks this copy.
let rules = { teach: true, read: true, sites: [] };
// Written out per scheme: Chrome refuses to grant "*://" (the manifest lists https and http).
const originsOf = (host) => {
  const h = host.split(":")[0];
  return ["https", "http"].flatMap((s) => [`${s}://${h}/*`, `${s}://*.${h}/*`]);
};
const walaaAllows = (host) => {
  const h = host.split(":")[0].replace(/^www\./, "");
  return !rules.sites.length || rules.sites.some((s) => h === s || h.endsWith("." + s));
};

async function grantedHosts() {
  const { origins = [] } = await chrome.permissions.getAll();
  return [
    ...new Set(
      origins
        .map((o) =>
          o
            .replace(/^[^:]+:\/\//, "")
            .replace(/\/.*$/, "")
            .replace(/^\*\./, ""),
        )
        .filter((h) => h && h !== "*" && !h.startsWith("localhost") && !h.startsWith("127.0.0.1")),
    ),
  ];
}

// The sites Chrome lets Walaa touch, each with Remove (Chrome forgets it at once).
async function showGranted() {
  const hosts = await grantedHosts();
  const list = $("granted");
  list.replaceChildren();
  $("grantedNone").hidden = hosts.length > 0;
  for (const h of hosts) {
    const row = document.createElement("li");
    const name = document.createElement("span");
    name.textContent = h;
    const remove = document.createElement("button");
    remove.className = "link";
    remove.textContent = "Remove";
    remove.addEventListener("click", async () => {
      await chrome.permissions.remove({ origins: originsOf(h) });
      await send({ kind: "walaa-hello" });
      showGranted();
    });
    row.append(name, remove);
    list.append(row);
  }
}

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

// sum: also ask Walaa's AI to sum the page up, and show it here ("Summarize this page").
async function readPage(sum = false) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!rules.read) return message("Reading a page is turned off in Walaa.");
  try {
    if (!walaaAllows(new URL(tab.url).host)) return message("Walaa doesn't allow this site. Add it in Walaa first.");
  } catch {
    return message("Open a web page first.");
  }
  const btn = $(sum ? "sumPage" : "readPage");
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = sum ? "Reading and summing up…" : "Reading…";
  try {
    const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readThisPage });
    const res = await walaa("/pages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) throw new Error("Walaa asks for sign-in: paste an access token under “Connection” below");
    if (res.status === 403) throw new Error(data.detail || "Walaa said no");
    if (!res.ok) throw new Error(data.detail || `Walaa answered ${res.status}`);
    if (sum) {
      const r = await walaa(`/pages/${encodeURIComponent(data.id)}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: "" }),
      });
      const report = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(report.detail || `Walaa answered ${r.status}`);
      const points = (report.points || []).map((p) => `• ${p}`).join("\n");
      message(
        `${report.summary}${points ? `\n\n${points}` : ""}\n\nThe full report (and its table for Excel) is in Walaa → Find for me → Report.`,
      );
      btn.textContent = label;
    } else {
      message(`Walaa has this page ✓ (${data.links} links).\nOpen Walaa → Find for me and press “Find in this page”.`);
      btn.textContent = "Read again";
    }
  } catch (err) {
    message(
      err.message.includes("Failed to fetch")
        ? "Couldn't reach Walaa. Start it with: python -m walaa server"
        : `Couldn't read this page: ${err.message}`,
    );
    btn.textContent = label;
  }
  btn.disabled = false;
}

$("runStop").addEventListener("click", async () => {
  $("runStop").disabled = true;
  await send({ kind: "walaa-run-stop" });
  message("Stopping: Walaa won't do the next step.");
});
$("pairAgain").addEventListener("click", async () => {
  await send({ kind: "walaa-pair-again" });
  $("pairOther").hidden = true;
  message("Paired with this Walaa.");
});

$("readPage").addEventListener("click", () => readPage(false));
$("sumPage").addEventListener("click", () => readPage(true));

async function init() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const { server, token } = await connection();
  $("server").value = server === DEFAULT_SERVER ? "" : server;
  $("token").placeholder = token ? `saved (…${token.slice(-4)})` : "wla_… (only if Walaa asks for sign-in)";
  const readable = /^https?:/.test(tab?.url || "") && !(tab.url || "").startsWith(server);
  $("readPage").disabled = !readable;
  $("sumPage").disabled = !readable;
  if (!readable) $("readHint").textContent = "Open a web page first (a Google search, a shop…), then press this.";
  try {
    const url = new URL(tab.url);
    if (url.protocol.startsWith("http")) $("hosts").value = url.host;
  } catch {}
  const { session } = await send({ kind: "walaa-status" });
  show(session);
  const run = await send({ kind: "walaa-run-status" });
  $("running").hidden = !run?.running;
  $("pairOther").hidden = !run?.other;
  await connect();
  showGranted();
  if (!session) await usePlan();
}

// Is Walaa there, and what does it allow? The answer decides what this popup offers.
async function connect() {
  $("version").textContent = `v${chrome.runtime.getManifest().version}`;
  try {
    const res = await walaa("/extension/policy");
    if (res.status === 401) throw new Error("sign-in");
    if (!res.ok) throw new Error(String(res.status));
    rules = await res.json();
    $("state").textContent = "Connected to Walaa";
    $("state").className = "state on";
    send({ kind: "walaa-hello" });
  } catch (err) {
    const { policy } = await chrome.storage.local.get("policy");
    if (policy) rules = policy;
    $("state").textContent = err.message === "sign-in" ? "Walaa asks for sign-in (Connection below)" : "Walaa isn't answering";
    $("state").className = "state off";
  }
  $("teachOff").hidden = rules.teach;
  $("idleForm").hidden = !rules.teach;
  $("readBox").hidden = !rules.read;
  $("walaaSites").textContent = rules.sites.length ? `Walaa allows: ${rules.sites.join(", ")}` : "";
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

// The side panel opens beside your tab while you show a task. Chrome lets it open only
// straight from a click, so the window is known before the click.
let windowId = null;
chrome.windows.getCurrent().then((w) => (windowId = w.id));
const openPanel = () => {
  if (windowId !== null && chrome.sidePanel) chrome.sidePanel.open({ windowId }).catch(() => {});
};
$("openPanel").addEventListener("click", () => {
  openPanel();
  window.close();
});

$("start").addEventListener("click", async () => {
  const allowedHosts = $("hosts")
    .value.split(",")
    .map((h) =>
      h
        .trim()
        .toLowerCase()
        .replace(/^[a-z]+:\/\//, "")
        .replace(/\/.*$/, ""),
    )
    .filter(Boolean);
  if (!allowedHosts.length) return message("Add at least one site, like docs.google.com");
  if (!rules.teach) return message("Teaching in Chrome is turned off in Walaa.");
  const refused = allowedHosts.filter((h) => !walaaAllows(h));
  if (refused.length) return message(`Walaa doesn't allow ${refused.join(", ")}. Add it in Walaa → Tools → Plugins first.`);
  // Chrome asks you, once per site: nothing is recorded where you say no.
  const yes = await chrome.permissions.request({ origins: allowedHosts.flatMap(originsOf), permissions: ["webNavigation"] });
  if (!yes) return message("Chrome didn't allow these sites, so nothing is recorded.");
  showGranted();
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const startUrl = tab?.url?.startsWith("http") ? tab.url : null;
  const res = await send({ kind: "walaa-start", task: $("task").value.trim(), allowedHosts, startUrl });
  if (!res.ok) return message(res.error);
  message("");
  show(res.session);
  $("openPanel").focus(); // next: the side panel, to see each step beside your tab
});

$("stop").addEventListener("click", async () => {
  const res = await send({ kind: "walaa-stop" });
  if (res.ok) {
    show(null);
    message(
      res.saved
        ? `Saved ${res.saved.steps} steps.\nNext, in VS Code's terminal:\npython -m walaa skill ${res.saved.file}`
        : "Stopped watching.",
    );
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
  if (server && !/^http:\/\/(localhost|127\.0\.0\.1):4317$/.test(server)) {
    // Another address (a server): Chrome asks you before the extension may talk to it.
    const yes = await chrome.permissions.request({ origins: [`${server}/*`] });
    if (!yes) return message("Chrome didn't allow that address.");
  }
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
    connect();
  } catch {
    message("Saved, but Walaa didn't answer at that address.");
  }
});
$("forgetToken").addEventListener("click", async () => {
  await chrome.storage.local.remove("token");
  $("token").placeholder = "wla_… (only if Walaa asks for sign-in)";
  message("The token is forgotten.");
});
