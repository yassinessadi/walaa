// Walaa background worker: holds the current session and keeps only the
// steps that happen on sites the user allowed. Everything else is dropped.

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

async function getSession() {
  const { session } = await chrome.storage.session.get("session");
  return session || null;
}
async function setSession(session) {
  await chrome.storage.session.set({ session });
  updateBadge(session);
  tellDashboard(session);
}

// Let the dashboard on this computer show what is being recorded, live.
// It only goes to localhost; if the server is off, nothing happens.
function tellDashboard(session) {
  walaa("/watch", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session }),
  }).catch(() => {});
}

function updateBadge(session) {
  chrome.action.setBadgeText({ text: session ? "REC" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#FF5A5A" });
}

const hostAllowed = (session, host) => !!session && session.allowedHosts.some((h) => host === h || host.endsWith("." + h));

// One write at a time, so fast clicks are never lost.
let queue = Promise.resolve();
function addStep(step) {
  queue = queue.then(async () => {
    const session = await getSession();
    if (!session || !hostAllowed(session, step.host)) return;
    session.steps.push(step);
    await setSession(session);
  });
  return queue;
}

// Chrome only adds content.js to pages loaded after the extension was installed
// or reloaded. Tabs that were already open (and single-page sites like YouTube,
// which never reload) would record nothing, so add it to them on Start.
async function injectIntoOpenTabs(session) {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map(async (tab) => {
      let host;
      try {
        const url = new URL(tab.url || "");
        if (!url.protocol.startsWith("http")) return;
        host = url.host;
      } catch {
        return;
      }
      if (!hostAllowed(session, host)) return;
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["content.js"] });
      } catch (_) {
        // a tab Chrome won't let extensions touch (Web Store, error pages): skip it
      }
    }),
  );
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.kind === "walaa-step") {
    addStep(msg.step);
    return false;
  }
  if (msg?.kind === "walaa-start") {
    const session = {
      id: new Date().toISOString().replace(/[:.]/g, "-"),
      task: msg.task || "Untitled task",
      allowedHosts: msg.allowedHosts,
      startedAt: Date.now(),
      steps: [],
    };
    if (msg.startUrl) {
      session.steps.push({ action: "goto", url: msg.startUrl, host: new URL(msg.startUrl).host, at: Date.now() });
    }
    setSession(session)
      .then(() => injectIntoOpenTabs(session))
      .then(() => reply({ ok: true, session }));
    return true;
  }
  if (msg?.kind === "walaa-status") {
    getSession().then((session) => reply({ session }));
    return true;
  }
  if (msg?.kind === "walaa-stop") {
    queue.then(async () => {
      const session = await getSession();
      if (!session) return reply({ ok: false, error: "Not recording." });
      const recording = { ...session, endedAt: Date.now() };
      try {
        const res = await walaa("/recordings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(recording),
        });
        if (res.status === 401) throw new Error("Walaa asks for sign-in: paste an access token under “Connection” in this popup");
        if (!res.ok) throw new Error(`Server answered ${res.status}`);
        const saved = await res.json();
        await setSession(null);
        reply({ ok: true, saved });
      } catch (err) {
        // Keep the session so nothing is lost; the popup offers a download.
        reply({
          ok: false,
          error: `Couldn't reach the Walaa server (${err.message}). Start it with: python -m walaa server`,
          recording,
        });
      }
    });
    return true;
  }
  if (msg?.kind === "walaa-discard") {
    setSession(null).then(() => reply({ ok: true }));
    return true;
  }
  return false;
});

// Addresses the user typed or opened from a bookmark become "go to" steps.
// Pages reached by clicking a link are left to the click step that caused them.
chrome.webNavigation.onCommitted.addListener(async (details) => {
  if (details.frameId !== 0) return;
  let host;
  try {
    host = new URL(details.url).host;
  } catch {
    return;
  }
  const typed = ["typed", "auto_bookmark", "generated", "start_page", "keyword"].includes(details.transitionType);
  addStep({
    action: typed ? "goto" : "navigated",
    url: details.url,
    host,
    transition: details.transitionType,
    at: Date.now(),
  });
});

// Right-click → "Walaa: read this": while recording on an allowed site, the text you
// right-clicked becomes a step that reads it each time the skill runs.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: "walaa-read", title: "Walaa: read this when the skill runs", contexts: ["all"] });
});
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId !== "walaa-read" || !tab?.id) return;
  const session = await getSession();
  let host = "";
  try {
    host = new URL(tab.url || "").host;
  } catch {
    return;
  }
  if (!hostAllowed(session, host)) return; // only while recording, only on sites you allowed
  chrome.tabs.sendMessage(tab.id, { kind: "walaa-read-here" }).catch(() => {});
});

getSession().then(updateBadge);
