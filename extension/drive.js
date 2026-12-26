// Walaa in your Chrome: runs a skill's steps in one tab, one step at a time, for a run that
// you started with "Run in my Chrome". Walaa (the program on this computer) decides every step,
// asks you before anything risky and keeps the log; this only does the step it is given, on the
// skill's sites, by code (never by mouse position). Loaded by background.js.

/* global chrome */

// Done in the page: find the element of a step by its saved selectors (the recorder's), or by
// its words, and do the step. Self-contained: Chrome copies it into the page.
function walaaDoStep(step, value) {
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const shown = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const roleOf = (el) => {
    const explicit = el.getAttribute("role");
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === "button") return "button";
    if (tag === "a" && el.hasAttribute("href")) return "link";
    if (tag === "select") return "combobox";
    if (tag === "textarea") return "textbox";
    if (tag === "input") {
      const t = (el.type || "text").toLowerCase();
      if (["button", "submit", "reset", "image"].includes(t)) return "button";
      if (t === "checkbox") return "checkbox";
      if (t === "radio") return "radio";
      return "textbox";
    }
    return null;
  };
  const labelOf = (el) => {
    const aria = el.getAttribute("aria-label");
    if (aria) return clean(aria);
    const by = el.getAttribute("aria-labelledby");
    if (by) {
      const txt = by
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.innerText || "")
        .join(" ");
      if (clean(txt)) return clean(txt);
    }
    if (el.labels && el.labels[0]) return clean(el.labels[0].innerText);
    const wrap = el.closest("label");
    if (wrap) {
      const own = [...wrap.childNodes]
        .filter((n) => n.nodeType === 3)
        .map((n) => n.textContent)
        .join(" ");
      if (clean(own)) return clean(own);
    }
    if (el.placeholder) return clean(el.placeholder);
    if (el.title) return clean(el.title);
    if (["button", "link"].includes(roleOf(el))) return clean(el.innerText || el.value);
    return "";
  };
  const resolve = (sel) => {
    try {
      if (sel.startsWith("css=")) return [...document.querySelectorAll(sel.slice(4))];
      let m = sel.match(/^role=([\w-]+)\[name=(".*")\]$/);
      if (m) {
        const name = JSON.parse(m[2]);
        return [...document.querySelectorAll("a,button,input,textarea,select,[role],[contenteditable=true]")].filter(
          (e) => roleOf(e) === m[1] && labelOf(e) === name,
        );
      }
      m = sel.match(/^text=(".*")$/);
      if (m) {
        const t = JSON.parse(m[1]);
        return [...document.querySelectorAll("a,button,[role=button],[role=link],input[type=submit]")].filter(
          (e) => clean(e.innerText || e.value) === t,
        );
      }
      return [...document.querySelectorAll(sel)];
    } catch (_) {
      return [];
    }
  };
  const first = (list) => list.find(shown) || null;

  let el = null;
  let how = "";
  if (step.pick) {
    const items = resolve(step.pick.items).filter(shown);
    const item = items[step.pick.index - 1];
    if (item) {
      el = step.pick.inner ? first(resolve(step.pick.inner).filter((x) => item.contains(x))) || item : item;
      how = `result #${step.pick.index}`;
    }
  }
  for (const sel of step.selectors || []) {
    if (el) break;
    el = first(resolve(sel));
    how = sel;
  }
  if (!el && step.label) {
    el = first(
      [...document.querySelectorAll("a,button,input,textarea,select,[role],[contenteditable=true]")].filter(
        (e) => labelOf(e) === step.label,
      ),
    );
    how = `by its words “${step.label}”`;
  }
  if (!el) return { ok: false, found: false, url: location.href };

  const type = (el.getAttribute("type") || "").toLowerCase();
  const hint = [el.getAttribute("autocomplete"), el.getAttribute("name"), el.id].join(" ").toLowerCase();
  const secret =
    type === "password" ||
    /cc-|one-time-code|current-password|new-password|passw|pwd|cvv|cvc|card.?num|cc.?num|security.?code|otp|(^|[\s_-])pin($|[\s_-])/.test(hint);
  if (secret && step.action !== "click") return { ok: false, found: true, secret: true, url: location.href };
  el.scrollIntoView({ block: "center" });
  const setValue = (v) => {
    el.focus();
    if (el.isContentEditable) {
      el.textContent = v;
    } else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter ? setter.call(el, v) : (el.value = v);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let text = "";
  if (step.action === "click") {
    el.click();
  } else if (step.action === "fill") {
    setValue(value);
  } else if (step.action === "select") {
    const opt = [...el.options].find((o) => o.value === value || clean(o.text) === clean(value));
    if (!opt) return { ok: false, found: true, url: location.href, error: `no option “${value}”` };
    el.value = opt.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (step.action === "press") {
    el.focus();
    const key = step.key || "Enter";
    const ev = (t) => new KeyboardEvent(t, { key, code: key, bubbles: true, cancelable: true });
    const go = el.dispatchEvent(ev("keydown"));
    el.dispatchEvent(ev("keyup"));
    if (go && key === "Enter" && el.form) el.form.requestSubmit();
  } else if (step.action === "read") {
    text = (["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName) ? el.value : el.innerText || "").replace(/\s+/g, " ").trim().slice(0, 2000);
  }
  return { ok: true, found: true, how, text, url: location.href };
}

// "Let Walaa try it in my Chrome": the page's buttons, links and fields, numbered, for the AI
// (the same list as Walaa's own browser makes, attempt.py ELEMENTS_JS). Self-contained.
function walaaLook() {
  const sel =
    "a[href], button, input:not([type=hidden]), textarea, select, [role=button], [role=link], [role=tab], " +
    "[role=menuitem], [role=option], [role=checkbox], [role=combobox], [role=searchbox], [role=textbox], [contenteditable=true]";
  document.querySelectorAll("[data-walaa-n]").forEach((x) => x.removeAttribute("data-walaa-n"));
  const elements = [...document.querySelectorAll(sel)].map((e, i) => {
    e.setAttribute("data-walaa-n", String(i)); // so Walaa acts on this very element
    const tag = e.tagName.toLowerCase();
    const type = (e.getAttribute("type") || "").toLowerCase();
    const role =
      e.getAttribute("role") ||
      (tag === "a" ? "link" : ["input", "textarea", "select"].includes(tag) ? (type === "search" ? "searchbox" : "field") : tag);
    const hint = [e.getAttribute("autocomplete"), e.getAttribute("name"), e.id].join(" ").toLowerCase();
    const secret =
      type === "password" ||
      /cc-|one-time-code|current-password|new-password|passw|pwd|cvv|cvc|card.?num|cc.?num|security.?code|otp|(^|[\s_-])pin($|[\s_-])/.test(hint);
    const name = (
      e.getAttribute("aria-label") ||
      e.innerText ||
      (e.value && tag !== "input" && e.value) ||
      e.placeholder ||
      e.title ||
      (e.labels && e.labels[0] && e.labels[0].innerText) ||
      e.getAttribute("name") ||
      ""
    )
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80);
    const typing =
      (["input", "textarea", "select"].includes(tag) && !["submit", "button", "checkbox", "radio", "reset", "image"].includes(type)) ||
      e.isContentEditable ||
      ["combobox", "searchbox", "textbox"].includes(role);
    const submit = (tag === "button" && (type === "submit" || (!type && !!e.form))) || (tag === "input" && ["submit", "image"].includes(type));
    const r = e.getBoundingClientRect();
    const value =
      typing && !secret
        ? (tag === "select" ? (e.selectedOptions[0] || {}).text || "" : e.isContentEditable ? e.innerText : e.value || "")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 60)
        : "";
    return {
      i,
      role,
      name,
      typing,
      secret,
      submit,
      value,
      select: tag === "select",
      search: type === "search" || role === "searchbox" || /search|بحث|recherche/i.test(name + " " + (e.getAttribute("name") || "")),
      visible: !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length) && r.bottom > -50,
      onscreen: r.top < innerHeight && r.bottom > 0,
    };
  });
  const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 1500);
  return { ok: true, url: location.href, title: document.title, text, elements };
}

// Do one step on an element "look" numbered: click, type, choose or Enter. Never a secret field.
function walaaAct(i, what, text) {
  const el = document.querySelector(`[data-walaa-n="${Number(i)}"]`);
  if (!el) return { ok: false, found: false, url: location.href, error: "it's not on the page any more" };
  const type = (el.getAttribute("type") || "").toLowerCase();
  const hint = [el.getAttribute("autocomplete"), el.getAttribute("name"), el.id].join(" ").toLowerCase();
  const secret =
    type === "password" ||
    /cc-|one-time-code|current-password|new-password|passw|pwd|cvv|cvc|card.?num|cc.?num|security.?code|otp|(^|[\s_-])pin($|[\s_-])/.test(hint);
  if (secret) return { ok: false, found: true, secret: true, url: location.href };
  el.scrollIntoView({ block: "center" });
  const clean = (s) => (s || "").replace(/\s+/g, " ").trim();
  if (what === "click") {
    el.click();
  } else if (what === "type") {
    el.focus();
    if (el.isContentEditable) el.textContent = text;
    else {
      const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
      setter ? setter.call(el, text) : (el.value = text);
    }
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (what === "choose") {
    const opt = [...(el.options || [])].find((o) => clean(o.text) === clean(text) || o.value === text);
    if (!opt) return { ok: false, found: true, url: location.href, error: `no option “${text}”` };
    el.value = opt.value;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  } else if (what === "enter") {
    el.focus();
    const ev = (t) => new KeyboardEvent(t, { key: "Enter", code: "Enter", bubbles: true, cancelable: true });
    const go = el.dispatchEvent(ev("keydown"));
    el.dispatchEvent(ev("keyup"));
    if (go && el.form) el.form.requestSubmit();
  } else return { ok: false, found: true, error: `unknown ${what}` };
  return { ok: true, found: true, url: location.href };
}

// Where a run ended and the first results on that page (the same as runner.py FOUND_JS).
function walaaFound(max) {
  const out = [];
  const seen = new Set();
  for (const a of document.querySelectorAll("a[href]")) {
    if (a.closest("header, nav, footer, [role=navigation], [role=banner], aside")) continue;
    const r = a.getBoundingClientRect();
    if (!(r.width || r.height)) continue;
    const text = (a.getAttribute("title") || a.innerText || a.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    if (text.length < 15 || text.length > 200 || !/^https?:/.test(a.href)) continue;
    const url = a.href.split("#")[0];
    if (seen.has(url) || url === location.href.split("#")[0]) continue;
    seen.add(url);
    out.push({ text, url });
    if (out.length >= max) break;
  }
  return { ok: true, url: location.href, title: document.title, found: out };
}

// A bar at the top of Walaa's tab while it works: what is happening, and Stop. In its own shadow
// root, so the page's styles and Walaa's own search for elements never see it. Self-contained.
function walaaBar(show) {
  const old = document.getElementById("walaa-run-bar");
  if (!show) return old?.remove();
  if (old) return;
  const host = document.createElement("div");
  host.id = "walaa-run-bar";
  host.style.cssText = "position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;";
  const root = host.attachShadow({ mode: "closed" });
  root.innerHTML = `<style>
      div{display:flex;gap:10px;align-items:center;font:600 13px system-ui,sans-serif;color:#fff;background:#4338ca;
      padding:6px 8px 6px 14px;border-radius:999px;box-shadow:0 6px 20px rgba(0,0,0,.25)}
      button{font:inherit;border:0;border-radius:999px;padding:4px 12px;background:#fff;color:#b91c1c;cursor:pointer}
    </style><div role="status"><span>Walaa is doing a task here</span><button type="button">Stop</button></div>`;
  root.querySelector("button").addEventListener("click", () => {
    chrome.runtime.sendMessage({ kind: "walaa-run-stop" });
    root.querySelector("span").textContent = "Stopping…";
  });
  document.documentElement.appendChild(host);
}

const DRIVE_MS = 25000; // one wait for the next step; Walaa answers sooner when it has one
let driving = false;

// Only the Walaa on this computer, the one this Chrome is paired with, gives commands.
const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

async function setBar(tabId, show) {
  await chrome.scripting.executeScript({ target: { tabId }, func: walaaBar, args: [show] }).catch(() => {});
}

// Walaa's tabs go in their own group, so they are never mixed with yours.
async function intoGroup(tab) {
  if (!chrome.tabGroups) return;
  try {
    const { driveGroup } = await chrome.storage.session.get("driveGroup");
    const group = await chrome.tabs.group({ tabIds: [tab.id], ...(driveGroup ? { groupId: driveGroup } : {}) });
    await chrome.tabGroups.update(group, { title: "Walaa", color: "purple" });
    await chrome.storage.session.set({ driveGroup: group });
  } catch (_) {
    await chrome.storage.session.remove("driveGroup"); // the group was closed: a new one next time
    try {
      const group = await chrome.tabs.group({ tabIds: [tab.id] });
      await chrome.tabGroups.update(group, { title: "Walaa", color: "purple" });
      await chrome.storage.session.set({ driveGroup: group });
    } catch (_) {
      // a window that can't have groups (a pop-up): the tab still works
    }
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function driveTab() {
  const { driveTab: id } = await chrome.storage.session.get("driveTab");
  if (id) {
    try {
      return await chrome.tabs.get(id);
    } catch (_) {
      // you closed it
    }
  }
  return null;
}

// Wait until the tab has loaded (a click or Enter may open another page).
async function settled(tabId, ms = 15000) {
  const end = Date.now() + ms;
  await sleep(600);
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    if (tab.status === "complete") return tab;
    await sleep(300);
  }
  return chrome.tabs.get(tabId).catch(() => null);
}

// Wait for the page Walaa just opened: the old page in the same tab still says "complete" until
// the new one starts loading, so wait to see it start (or the tab already on that address).
async function opened(tabId, url, ms = 20000) {
  const end = Date.now() + ms;
  let started = false;
  while (Date.now() < end) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return null;
    if (tab.status === "loading" || tab.pendingUrl) started = true;
    if (tab.status === "complete" && !tab.pendingUrl && (started || tab.url === url)) return tab;
    await sleep(150);
  }
  return chrome.tabs.get(tabId).catch(() => null);
}

const hostIn = (hosts, u) => {
  try {
    const h = new URL(u).host;
    return hosts.some((x) => h === x || h.endsWith("." + x));
  } catch (_) {
    return false;
  }
};

// One thing Walaa asked for.
async function doCommand(cmd) {
  const hosts = cmd.hosts || [];
  const p = await policy();
  const allowedBy = (h) => !p.sites.length || p.sites.some((s) => h.split(":")[0] === s || h.split(":")[0].endsWith("." + s));
  if (!p.teach) return { ok: false, error: "Walaa in Chrome is turned off in Walaa (Tools → Sites & extension)." };
  const refused = hosts.filter((h) => !allowedBy(h));
  if (refused.length) return { ok: false, error: `Walaa doesn't allow ${refused.join(", ")}.` };
  if (!(await chrome.permissions.contains({ origins: hosts.flatMap(originsOf) }))) return { ok: false, needs: hosts };

  if (cmd.op === "open") {
    if (!hostIn(hosts, cmd.url)) return { ok: false, error: "not one of the skill's sites" };
    let tab = await driveTab();
    if (tab) await chrome.tabs.update(tab.id, { url: cmd.url, active: true });
    else {
      tab = await chrome.tabs.create({ url: cmd.url, active: true });
      await chrome.storage.session.set({ driveTab: tab.id });
      await intoGroup(tab);
    }
    tab = await opened(tab.id, cmd.url);
    if (tab) await setBar(tab.id, true);
    return tab ? { ok: true, url: tab.url } : { ok: false, error: "the tab closed" };
  }
  const tab = await driveTab();
  if (!tab) return { ok: false, closed: true, error: "You closed Walaa's tab." };
  if (cmd.op === "where") return { ok: true, url: tab.url, title: tab.title };
  if (!hostIn(hosts, tab.url || "")) return { ok: false, elsewhere: true, url: tab.url };
  if (cmd.op === "step") {
    let result;
    const end = Date.now() + (cmd.waitMs || 8000);
    do {
      const [res] = await chrome.scripting
        .executeScript({ target: { tabId: tab.id }, func: walaaDoStep, args: [cmd.step, cmd.value ?? ""] })
        .catch((e) => [{ result: { ok: false, found: false, error: String(e?.message || e) } }]);
      result = res?.result || { ok: false, found: false };
      if (result.found) break;
      await sleep(400);
    } while (Date.now() < end);
    if (result.ok && ["click", "press"].includes(cmd.step.action)) {
      const after = await settled(tab.id);
      result.url = after?.url || result.url;
    }
    await setBar(tab.id, true); // a new page after a click has no bar yet
    return result;
  }
  if (cmd.op === "ended") {
    await setBar(tab.id, false);
    const [res] = await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: walaaFound, args: [5] })
      .catch(() => [{ result: { ok: true, url: tab.url, title: tab.title, found: [] } }]);
    return res?.result || { ok: true, url: tab.url, title: tab.title, found: [] };
  }
  if (cmd.op === "look") {
    const [res] = await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: walaaLook })
      .catch((e) => [{ result: { ok: false, error: String(e?.message || e) } }]);
    return res?.result || { ok: false, error: "couldn't read the page" };
  }
  if (cmd.op === "act") {
    if (!["click", "type", "choose", "enter"].includes(cmd.do)) return { ok: false, error: "unknown step" };
    const [res] = await chrome.scripting
      .executeScript({ target: { tabId: tab.id }, func: walaaAct, args: [cmd.i, cmd.do, String(cmd.text ?? "")] })
      .catch((e) => [{ result: { ok: false, error: String(e?.message || e) } }]);
    const result = res?.result || { ok: false };
    if (result.ok && ["click", "enter"].includes(cmd.do)) {
      const after = await settled(tab.id);
      result.url = after?.url || result.url;
    }
    return result;
  }
  if (cmd.op === "record-start") {
    // the whole try is recorded in this tab: Walaa's steps and the ones you show
    await chrome.tabs.update(tab.id, { active: true });
    return startSession({ task: cmd.task, allowedHosts: hosts, lessonFor: "drive" });
  }
  if (cmd.op === "show-start") {
    await chrome.tabs.update(tab.id, { active: true });
    return startSession({ task: cmd.task, allowedHosts: hosts, lessonFor: "drive" });
  }
  if (cmd.op === "show-end") {
    await queue;
    const session = await getSession();
    await setSession(null);
    await stopRecorder();
    return { ok: true, steps: session?.lessonFor === "drive" ? session.steps : [] };
  }
  return { ok: false, error: `unknown ${cmd.op}` };
}

// What Walaa is told about a command. Kept until Walaa has it: Chrome may stop this worker at any
// moment, and the next one sends it then. A command noted but never finished is reported as
// interrupted, never done again (a click that sends must not happen twice).
async function report() {
  const { doing } = await chrome.storage.local.get("doing");
  if (!doing) return true;
  const result = doing.result || { ok: false, interrupted: true, error: "Chrome stopped Walaa's extension during this step" };
  try {
    await walaa(`/chrome/done/${doing.id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(result),
    });
  } catch (_) {
    return false; // Walaa isn't answering: try again before asking for anything new
  }
  await chrome.storage.local.remove("doing"); // Walaa has it (or no run waits for it any more)
  return true;
}

// You pressed Stop (the bar in Walaa's tab, or the popup): the next command isn't done.
async function stopAsked() {
  const { runStop } = await chrome.storage.session.get("runStop");
  return !!runStop && Date.now() - runStop < 15 * 60 * 1000; // an old Stop doesn't stop a new run
}

// Stop: the run's next command isn't done, and Walaa stops the run now (even while it waits for you).
async function stopRun() {
  await chrome.storage.session.set({ runStop: Date.now() });
  await walaa("/runs/active/stop", { method: "POST" }).catch(() => {});
}

async function drivingBadge(on) {
  await chrome.action.setBadgeText({ text: on ? "RUN" : "" }).catch(() => {});
  if (on) await chrome.action.setBadgeBackgroundColor({ color: "#4338ca" }).catch(() => {});
  if (on) chrome.alarms.create("walaa-drive", { periodInMinutes: 0.5 }); // wakes a stopped worker up
  else chrome.alarms.clear("walaa-drive");
}

// While a run in Chrome is going: ask Walaa for the next step, do it, answer, again.
async function drive() {
  if (driving) return;
  const { server } = await connection();
  if (!LOCAL.test(server)) return; // runs only come from the Walaa on this computer
  const { pairKey } = await chrome.storage.local.get("pairKey");
  if (!pairKey) return; // not paired yet: Walaa's hello pairs it
  driving = true;
  let idle = 0;
  try {
    while (idle < 3) {
      if (!(await report())) {
        await sleep(3000);
        continue;
      }
      let cmd = null;
      try {
        const res = await walaa(`/chrome/next?wait=${DRIVE_MS}`, { method: "POST" }); // POST: Chrome sends our Origin
        if (res.ok) {
          const got = await res.json();
          if (got.key !== pairKey) return; // not the Walaa this Chrome is paired with
          cmd = got.command;
        }
      } catch (_) {
        await sleep(3000); // Walaa isn't answering
      }
      if (!cmd) {
        idle += 1;
        continue;
      }
      idle = 0;
      await drivingBadge(true);
      await chrome.storage.local.set({ doing: { id: cmd.id, op: cmd.op } });
      let result;
      if (await stopAsked()) {
        await chrome.storage.session.remove("runStop");
        result = { ok: false, stopped: true };
        const tab = await driveTab();
        if (tab) await setBar(tab.id, false);
      } else {
        try {
          result = await doCommand(cmd);
        } catch (e) {
          result = { ok: false, error: String(e?.message || e) };
        }
      }
      await chrome.storage.local.set({ doing: { id: cmd.id, op: cmd.op, result } });
      await report();
    }
  } finally {
    driving = false;
    await drivingBadge(false);
    const tab = await driveTab();
    if (tab) await setBar(tab.id, false);
  }
}
