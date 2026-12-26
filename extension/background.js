// Walaa background worker: holds the current session and keeps only the
// steps that happen on sites the user allowed. Everything else is dropped.
//
// Two locks: Walaa's policy (GET /extension/policy: may it teach, read, and on which sites) and
// Chrome's own (optional host permissions: Chrome asks you for each site, nothing by default).
// The recorder runs only on sites that pass both, and only while you record.

// "Run in my Chrome": Walaa runs a skill's steps in a tab of this Chrome (drive.js).
importScripts("drive.js");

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

// Walaa's policy: kept from the last time Walaa answered (it checks again on its side anyway).
const OPEN_POLICY = { teach: true, read: true, sites: [] };
async function policy() {
  try {
    const res = await walaa("/extension/policy");
    if (res.ok) {
      const p = await res.json();
      await chrome.storage.local.set({ policy: p });
      return p;
    }
  } catch {
    // Walaa is off: the last policy it gave
  }
  const { policy: kept } = await chrome.storage.local.get("policy");
  return kept || OPEN_POLICY;
}

// The sites Chrome lets Walaa touch (you allowed each one), as hosts.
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

// Tell Walaa the extension is here: its version and the sites Chrome allows. The store card
// shows "Connected"; Walaa answers with its policy.
async function hello() {
  try {
    const res = await walaa("/extension/hello", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        version: chrome.runtime.getManifest().version,
        granted: await grantedHosts(),
        id: chrome.runtime.id,
      }),
    });
    if (res.ok) {
      const p = await res.json();
      const { driveKey, ...policy } = p;
      await chrome.storage.local.set({ policy });
      // Paired with the Walaa on this computer: its key, kept the first time. Commands that don't
      // carry it are refused (drive.js), so only this Walaa can run skills in this Chrome.
      const { server } = await connection();
      if (driveKey && LOCAL.test(server)) {
        const { pairKey } = await chrome.storage.local.get("pairKey");
        if (!pairKey) await chrome.storage.local.set({ pairKey: driveKey, pairOther: false });
        else await chrome.storage.local.set({ pairOther: pairKey !== driveKey });
      }
      if (p.drive) drive(); // a run waits for this Chrome (e.g. a scheduled one)
    }
  } catch {
    // Walaa isn't running: it will hear from us next time
  }
}
chrome.runtime.onStartup.addListener(hello);
chrome.alarms.create("walaa-hello", { periodInMinutes: 2 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === "walaa-hello") hello();
  if (a.name === "walaa-drive") drive(); // a run is going: carry on if Chrome stopped this worker
});
chrome.permissions.onAdded.addListener(() => {
  hello();
  listenToAddresses();
});
chrome.permissions.onRemoved.addListener(hello);

// The match patterns for a site and its subdomains (ports aren't part of a pattern).
// Written out per scheme: Chrome refuses to grant "*://" (the manifest lists https and http).
const originsOf = (host) => {
  const h = host.split(":")[0];
  return ["https", "http"].flatMap((s) => [`${s}://${h}/*`, `${s}://*.${h}/*`]);
};

function updateBadge(session) {
  chrome.action.setBadgeText({ text: session ? "REC" : "" });
  chrome.action.setBadgeBackgroundColor({ color: "#FF5A5A" });
}

const hostAllowed = (session, host) => !!session && session.allowedHosts.some((h) => host === h || host.endsWith("." + h));

// Clicks with these words always wait for your OK when the skill runs (the same words as
// RISKY in walaa/skills/build.py, which checks again when the skill is made).
const RISKY =
  /\b(send|submit|pay|buy|purchase|checkout|order|delete|remove|discard|confirm|publish|post|share|transfer|approve|sign)\b|envoyer|supprimer|payer|confirmer|publier|إرسال|ارسال|حذف|دفع|تأكيد|نشر|شراء/i;
const firstSelector = (step) => (step.target?.selectors || [])[0] || "";

// One write at a time, so fast clicks are never lost. Resolves to whether the step was kept:
// not while paused, and only on the sites you allowed.
let queue = Promise.resolve();
function addStep(step) {
  const kept = queue.then(async () => {
    const session = await getSession();
    if (!session || session.paused || !hostAllowed(session, step.host)) return false;
    if (step.action === "click" && RISKY.test(`${step.text || ""} ${step.target?.label || ""}`)) step.asksFirst = true;
    if (step.action === "fill" && !step.secret) {
      // You typed into the same box again: keep your answer to "Is this different each time?"
      const before = [...session.steps].reverse().find((s) => s.action === "fill" && firstSelector(s) === firstSelector(step));
      if (before && typeof before.varies === "boolean") step.varies = before.varies;
    }
    session.steps.push(step);
    await setSession(session);
    return true;
  });
  queue = kept.catch(() => false);
  return kept;
}

// The side panel's buttons. Each one changes the session in the same queue as the steps.
function changeSession(change) {
  const done = queue.then(async () => {
    const session = await getSession();
    if (!session) return { ok: false, error: "Not recording." };
    change(session);
    await setSession(session);
    return { ok: true, session };
  });
  queue = done.catch(() => null);
  return done;
}
const undoLast = (session) => {
  // page loads that came with the step go with it
  while (session.steps.length && session.steps[session.steps.length - 1].action === "navigated") session.steps.pop();
  session.steps.pop();
};

// Chrome only adds content.js to pages loaded after the extension was installed
// or reloaded. Tabs that were already open (and single-page sites like YouTube,
// which never reload) would record nothing, so add it to them on Start.
async function injectIntoOpenTabs(session) {
  const origins = session.allowedHosts.flatMap(originsOf);
  // New pages on these sites get the recorder too, until Stop.
  try {
    await chrome.scripting.unregisterContentScripts({ ids: ["walaa-recorder"] });
  } catch {
    // none yet
  }
  try {
    await chrome.scripting.registerContentScripts([
      { id: "walaa-recorder", matches: origins, js: ["content.js"], runAt: "document_idle", persistAcrossSessions: false },
    ]);
  } catch {
    // a site Chrome didn't allow: nothing is recorded there
  }
  const tabs = await chrome.tabs.query({ url: origins });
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
    addStep(msg.step).then(
      (kept) => reply({ kept }),
      () => reply({ kept: false }),
    );
    return true;
  }
  if (msg?.kind === "walaa-pause") {
    changeSession((s) => (s.paused = !!msg.paused)).then(reply);
    return true;
  }
  if (msg?.kind === "walaa-undo") {
    changeSession(undoLast).then(reply);
    return true;
  }
  if (msg?.kind === "walaa-varies") {
    changeSession((s) => {
      const step = s.steps[msg.index];
      if (step && (step.action === "fill" || step.action === "select") && !step.secret) step.varies = !!msg.varies;
    }).then(reply);
    return true;
  }
  if (msg?.kind === "walaa-hello") {
    hello().then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.kind === "walaa-start") {
    startSession(msg).then(reply);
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
      stopAndSave(session, reply);
    });
    return true;
  }
  if (msg?.kind === "walaa-run-stop") {
    stopRun().then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.kind === "walaa-run-status") {
    Promise.all([chrome.action.getBadgeText({}), chrome.storage.local.get(["pairKey", "pairOther"])]).then(([badge, p]) =>
      reply({ running: badge === "RUN", paired: !!p.pairKey, other: !!p.pairOther }),
    );
    return true;
  }
  if (msg?.kind === "walaa-pair-again") {
    // This Chrome was paired with another Walaa (it was unpaired there, or reinstalled): forget it.
    chrome.storage.local
      .remove(["pairKey", "pairOther"])
      .then(hello)
      .then(() => reply({ ok: true }));
    return true;
  }
  if (msg?.kind === "walaa-discard") {
    setSession(null)
      .then(stopRecorder)
      .then(() => reply({ ok: true }));
    return true;
  }
  return false;
});

// Start recording: Walaa must allow teaching on these sites, and Chrome must allow each one.
async function startSession(msg) {
  const p = await policy();
  if (!p.teach) return { ok: false, error: "Teaching in Chrome is turned off in Walaa (Tools → Sites & extension)." };
  const allowedBy = (h) => !p.sites.length || p.sites.some((s) => h.split(":")[0] === s || h.split(":")[0].endsWith("." + s));
  const notInWalaa = msg.allowedHosts.filter((h) => !allowedBy(h));
  if (notInWalaa.length) return { ok: false, error: `Walaa doesn't allow ${notInWalaa.join(", ")}. Add it in Walaa first.` };
  if (!(await chrome.permissions.contains({ origins: msg.allowedHosts.flatMap(originsOf) })))
    return { ok: false, error: "Chrome didn't allow these sites.", needs: msg.allowedHosts };
  {
    const session = {
      id: new Date().toISOString().replace(/[:.]/g, "-"),
      task: msg.task || "Untitled task",
      allowedHosts: msg.allowedHosts,
      startedAt: Date.now(),
      steps: [],
    };
    // A "show me this step" question from a run: what you do goes to that question, not to a recording.
    if (msg.lessonFor) session.lessonFor = msg.lessonFor;
    if (msg.startUrl) {
      session.steps.push({ action: "goto", url: msg.startUrl, host: new URL(msg.startUrl).host, at: Date.now() });
    }
    await setSession(session);
    await injectIntoOpenTabs(session);
    await listenToAddresses();
    return { ok: true, session };
  }
}

async function stopAndSave(session, reply) {
  const recording = { ...session, endedAt: Date.now() };
  if (session.lessonFor === "drive") {
    // Watching for a try or a run in Chrome: Walaa takes the steps itself when it needs them.
    // Pressed here, that run is over (or will ask again): just stop watching.
    await setSession(null);
    await stopRecorder();
    return reply({ ok: true, saved: null });
  }
  try {
    const res = session.lessonFor
      ? await walaa(`/approvals/${session.lessonFor}/shown`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ steps: session.steps.slice(0, 500) }),
        })
      : await walaa("/recordings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(recording),
        });
    if (session.lessonFor && (res.status === 404 || res.status === 409)) {
      // the run stopped or someone answered already: nothing to send it to
      await setSession(null);
      await stopRecorder();
      return reply({ ok: false, error: "The run isn't waiting for this any more." });
    }
    if (res.status === 401) {
      // Keep the session (nothing is lost); say what to do, not "couldn't reach".
      return reply({
        ok: false,
        error:
          "Walaa asks for sign-in: paste an access token with the member role under “Connection” in this popup, then press Done again.",
        recording,
      });
    }
    if (res.status === 403) {
      const why = (await res.json().catch(() => ({}))).detail || "Walaa said no";
      await setSession(null);
      await stopRecorder();
      return reply({ ok: false, error: why, recording });
    }
    if (!res.ok) throw new Error(`Server answered ${res.status}`);
    const saved = await res.json();
    await setSession(null);
    await stopRecorder();
    reply({ ok: true, saved });
  } catch (err) {
    // Keep the session so nothing is lost; the popup offers a download.
    reply({
      ok: false,
      error: `Couldn't reach the Walaa server (${err.message}). Start it with: python -m walaa server`,
      recording,
    });
  }
}

async function stopRecorder() {
  try {
    await chrome.scripting.unregisterContentScripts({ ids: ["walaa-recorder"] });
  } catch {
    // it wasn't there
  }
}

// Addresses the user typed or opened from a bookmark become "go to" steps.
// Pages reached by clicking a link are left to the click step that caused them.
// Only once you allowed it (Chrome asks the first time you record): webNavigation is optional.
let listening = false;
async function listenToAddresses() {
  if (listening || !(await chrome.permissions.contains({ permissions: ["webNavigation"] }))) return;
  listening = true;
  chrome.webNavigation.onCommitted.addListener(onAddress);
}
async function onAddress(details) {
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
}
listenToAddresses();

// Right-click → "Walaa: read this": while recording on an allowed site, the text you
// right-clicked becomes a step that reads it each time the skill runs.
chrome.runtime.onInstalled.addListener(() => {
  // After an update the old item can still be there: remove it first, and read any error so
  // Chrome doesn't report it as unchecked.
  chrome.contextMenus.removeAll(() => {
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      { id: "walaa-read", title: "Walaa: read this when the skill runs", contexts: ["all"] },
      () => void chrome.runtime.lastError,
    );
  });
  hello().catch(() => {});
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

// Type "w red bag" in the address bar: Walaa search (search.html) with those words.
// Suggestions under the address bar while you type after "w" (from your search engine, through Walaa).
const xml = (t) => t.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
chrome.omnibox.onInputChanged.addListener(async (text, suggest) => {
  const t = text.trim();
  if (t.length < 2) return;
  try {
    const { server, token } = await connection();
    const r = await fetch(`${server}/search/suggest?q=${encodeURIComponent(t)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!r.ok) return;
    const list = await r.json();
    suggest(list.slice(0, 6).map((s) => ({ content: s, description: xml(s) })));
  } catch {
    // no suggestions: Walaa isn't running, or the engine gave none
  }
});

chrome.omnibox.onInputEntered.addListener((text, disposition) => {
  const url = chrome.runtime.getURL(`search.html?q=${encodeURIComponent(text)}`);
  if (disposition === "currentTab") chrome.tabs.update({ url });
  else chrome.tabs.create({ url, active: disposition === "newForegroundTab" });
});

// Find by picture, live (the Walaa app's own page asks, by this extension's id): open a few
// result pages in your Chrome, in a small minimized window, read each page's product photo and
// price, then close them. Only when Walaa lets the extension read pages, only on sites you allowed
// in Chrome (you are asked for the others), and nothing is clicked, typed or sent.
const APP_ORIGINS = ["http://localhost:4317", "http://127.0.0.1:4317"];
const MAX_VISIT = 8;
const PAGE_WAIT_MS = 15000;

chrome.runtime.onMessageExternal.addListener((msg, sender, reply) => {
  if (!APP_ORIGINS.includes(sender.origin)) return false;
  if (msg?.kind === "walaa-ping") {
    reply({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (msg?.kind === "walaa-watch-status") {
    // Is it really watching? (Walaa's screen asks, in case Walaa missed the stop.)
    getSession().then((session) => reply({ ok: true, watching: !!session }));
    return true;
  }
  if (msg?.kind === "walaa-watch-done" || msg?.kind === "walaa-watch-discard") {
    // The buttons on Walaa's "watching" screen: the same as Done / Throw this away in the popup.
    queue.then(async () => {
      const session = await getSession();
      if (!session) return reply({ ok: true, saved: null });
      if (msg.kind === "walaa-watch-done") return stopAndSave(session, reply);
      await setSession(null);
      await stopRecorder();
      reply({ ok: true, saved: null });
    });
    return true;
  }
  if (msg?.kind === "walaa-visit") {
    visit(msg.urls).then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.kind === "walaa-drive") {
    // "Run in my Chrome" was pressed: the skill's sites must be allowed in Chrome first.
    const hosts = (msg.hosts || []).filter((h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h)).slice(0, 20);
    chrome.permissions.contains({ origins: hosts.flatMap(originsOf) }).then((ok) => {
      if (!ok) return reply({ ok: false, needs: hosts });
      if (!msg.check) drive(); // check: only whether the sites are allowed (a schedule being made)
      reply({ ok: true });
    });
    return true;
  }
  if (msg?.kind === "walaa-show") {
    // "Show me in Chrome": record you doing a step of a run here, on the skill's sites only.
    showInChrome(msg).then(reply, (e) => reply({ ok: false, error: String(e?.message || e) }));
    return true;
  }
  if (msg?.kind === "walaa-show-done") {
    queue.then(async () => {
      const session = await getSession();
      if (!session?.lessonFor) return reply({ ok: false, error: "Nothing is being shown in Chrome." });
      stopAndSave(session, reply);
    });
    return true;
  }
  if (msg?.kind === "walaa-allow") {
    const hosts = (msg.hosts || []).filter((h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h)).slice(0, 40);
    const why = msg.for === "skill" ? "&for=skill" : ""; // a skill to run or show in your Chrome, else Find by picture
    chrome.tabs.create({ url: chrome.runtime.getURL(`allow.html?hosts=${encodeURIComponent(hosts.join(","))}${why}`) });
    reply({ ok: true });
    return false;
  }
  return false;
});

async function showInChrome(msg) {
  if (!/^[0-9a-f]{8}$/.test(msg.approval || "")) return { ok: false, error: "No question to answer." };
  const hosts = (msg.hosts || []).filter((h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h)).slice(0, 20);
  if (!hosts.length || !hostOf(msg.url)) return { ok: false, error: "No page to show it on." };
  const current = await getSession();
  if (current && current.lessonFor !== msg.approval)
    return { ok: false, error: "You're recording something else in Chrome: finish it first." };
  const started = await startSession({ task: msg.task, allowedHosts: hosts, lessonFor: msg.approval });
  if (!started.ok) return started;
  await chrome.tabs.create({ url: msg.url, active: true });
  return { ok: true };
}

const hostOf = (u) => {
  try {
    const url = new URL(u);
    return /^https?:$/.test(url.protocol) ? url.host : "";
  } catch {
    return "";
  }
};

async function visit(urls) {
  urls = (urls || []).filter((u) => hostOf(u)).slice(0, MAX_VISIT);
  if (!urls.length) return { ok: true, pages: [] };
  const p = await policy();
  if (!p.read) return { ok: false, error: "Reading pages is turned off in Walaa (Tools → Sites & extension)." };
  const allowedBy = (h) => !p.sites.length || p.sites.some((s) => h.split(":")[0] === s || h.split(":")[0].endsWith("." + s));
  const hosts = [...new Set(urls.map(hostOf))];
  const refused = hosts.filter((h) => !allowedBy(h));
  urls = urls.filter((u) => allowedBy(hostOf(u)));
  const needs = [];
  for (const h of hosts.filter(allowedBy)) {
    const ok = await chrome.permissions.contains({ origins: [`https://${h.split(":")[0]}/*`] });
    if (!ok) needs.push(h);
  }
  if (needs.length) return { ok: false, needs, refused };
  if (!urls.length) return { ok: true, pages: [], refused };
  const win = await chrome.windows.create({ url: urls, state: "minimized", focused: false });
  try {
    const pages = await Promise.all(
      (win.tabs || []).map(async (tab, i) => {
        const url = urls[i];
        try {
          await loaded(tab.id);
          const [res] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readProduct });
          return { url, ...(res?.result || {}) };
        } catch (e) {
          return { url, error: String(e?.message || e).slice(0, 200) };
        }
      }),
    );
    return { ok: true, pages, refused };
  } finally {
    chrome.windows.remove(win.id).catch(() => {});
  }
}

function loaded(tabId) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tick = async () => {
      try {
        const t = await chrome.tabs.get(tabId);
        if (t.status === "complete") return setTimeout(resolve, 700); // a moment for script-made product data
      } catch (e) {
        return reject(e);
      }
      if (Date.now() - start > PAGE_WAIT_MS) return resolve(); // read what is there
      setTimeout(tick, 250);
    };
    tick();
  });
}

// Runs in the page: the product's own data (JSON-LD, og:/product: tags, microdata), nothing else.
function readProduct() {
  const out = {};
  const meta = (names) => {
    for (const n of names) {
      const el = document.querySelector(`meta[property="${n}"], meta[name="${n}"], meta[itemprop="${n}"]`);
      if (el && el.getAttribute("content")) return el.getAttribute("content").trim();
    }
    return "";
  };
  const items = [];
  const walk = (x) => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) return x.forEach(walk);
    items.push(x);
    if (x["@graph"]) walk(x["@graph"]);
  };
  for (const s of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      walk(JSON.parse(s.textContent));
    } catch {}
  }
  const isType = (x, t) => [].concat(x["@type"] || []).some((v) => String(v).toLowerCase() === t);
  const product = items.find((x) => isType(x, "product")) || items.find((x) => isType(x, "productgroup"));
  const pick = (v) => (Array.isArray(v) ? v[0] : v);
  if (product) {
    out.title = product.name || "";
    const b = pick(product.brand);
    out.brand = typeof b === "string" ? b : (b && b.name) || "";
    const img = pick(product.image);
    out.photo = typeof img === "string" ? img : (img && (img.url || img.contentUrl)) || "";
    let offer = pick(product.offers);
    if (offer && offer.offers) offer = pick(offer.offers);
    if (offer) {
      out.price = offer.price ?? offer.lowPrice ?? "";
      out.currency = offer.priceCurrency || "";
      out.stock = offer.availability || "";
    }
  }
  out.title = out.title || meta(["og:title", "twitter:title"]) || document.title || "";
  out.photo = out.photo || meta(["og:image", "og:image:url", "twitter:image", "image"]);
  out.price = out.price || meta(["product:price:amount", "og:price:amount", "price"]);
  out.currency = out.currency || meta(["product:price:currency", "og:price:currency", "priceCurrency"]);
  out.stock = out.stock || meta(["product:availability", "og:availability", "availability"]);
  out.brand = out.brand || meta(["product:brand", "og:brand", "brand"]);
  if (!out.price) {
    const el = document.querySelector('[itemprop="price"]');
    if (el) out.price = el.getAttribute("content") || el.textContent;
  }
  try {
    out.photo = out.photo ? new URL(out.photo, location.href).href : "";
  } catch {
    out.photo = "";
  }
  out.landed = location.href;
  for (const k of Object.keys(out)) out[k] = String(out[k] ?? "").slice(0, 600);
  return out;
}
