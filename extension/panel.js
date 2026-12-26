// Walaa's side panel: beside your own tab while you show Walaa a task.
// It starts and stops watching, pauses, shows each step in plain words as you do it,
// asks whether a typed value changes each time, and undoes the last step.
// The steps live in the background worker's session (chrome.storage.session); this page
// only shows them and sends the buttons' wishes to the worker.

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
async function send(msg) {
  for (let tries = 0; ; tries++) {
    try {
      return (await chrome.runtime.sendMessage(msg)) ?? {};
    } catch {
      if (tries >= 1) return { ok: false, error: t("The extension is starting again: close this panel and open it once more.") };
      await new Promise((r) => setTimeout(r, 400));
    }
  }
}

const $ = (id) => document.getElementById(id);
const originsOf = (host) => {
  const h = host.split(":")[0];
  return ["https", "http"].flatMap((s) => [`${s}://${h}/*`, `${s}://*.${h}/*`]);
};

// ------------------------------------------------------------------ words
const AR = {
  "Show Walaa once": "أرِ ولاء مرة واحدة",
  "Walaa isn't answering. Start Walaa on this computer, then try again.": "ولاء لا يردّ. شغّل ولاء على هذا الحاسوب ثم حاول مجدداً.",
  "Try again": "حاول مجدداً",
  "Teaching in Chrome is turned off in Walaa (Tools → Sites & extension).":
    "التعليم في Chrome متوقف في ولاء (الأدوات ← المواقع والإضافة).",
  Task: "المهمة",
  "Only on these sites": "فقط على هذه المواقع",
  "Filled in from Walaa.": "عبّأته من ولاء.",
  "Start watching": "ابدأ المشاهدة",
  "Watching you": "أشاهدك الآن",
  "Paused: I record nothing": "متوقف مؤقتاً: لا أسجّل شيئاً",
  Pause: "إيقاف مؤقت",
  Continue: "تابِع",
  "I never record passwords, card numbers or codes. Send, Pay and Delete always ask you first when it runs.":
    "لا أسجّل أبداً كلمات المرور ولا أرقام البطاقات ولا الرموز. والإرسال والدفع والحذف تسألك دائماً قبل التنفيذ.",
  "Is this different each time?": "هل يختلف هذا في كل مرة؟",
  "Yes, it changes": "نعم، يتغيّر",
  "No, always the same": "لا، هو نفسه دائماً",
  "What I learned": "ما تعلّمته",
  "Do the task the way you always do. Each step appears here.": "أنجز المهمة كما تفعل دائماً، وستظهر كل خطوة هنا.",
  "Undo last step": "تراجع عن آخر خطوة",
  "I'm done": "انتهيت",
  "Back to Walaa": "عُد إلى ولاء",
  "Only on {hosts}": "فقط على {hosts}",
  "Opened {where}": "فتحتَ {where}",
  "Clicked “{what}”": "نقرتَ «{what}»",
  "Typed “{value}” into “{what}”": "كتبتَ «{value}» في «{what}»",
  "Typed into “{what}”": "كتبتَ في «{what}»",
  "Chose “{value}” in “{what}”": "اخترتَ «{value}» في «{what}»",
  "Pressed {key}": "ضغطتَ {key}",
  "Will read “{what}”": "سأقرأ «{what}»",
  "asks you first": "يسألك أولاً",
  "not kept": "لا يُحفظ",
  "changes each time": "يتغيّر كل مرة",
  "always the same": "ثابت",
  "You typed “{value}” into “{what}”.": "كتبتَ «{value}» في «{what}».",
  "Saved {n} steps. Back in Walaa, press Make skill.": "حفظتُ {n} خطوة. في ولاء اضغط «اصنع المهارة».",
  "Sent to Walaa.": "أرسلته إلى ولاء.",
  "Stopped watching.": "توقفتُ عن المشاهدة.",
  "Add at least one site, like shop.example.com": "أضف موقعاً واحداً على الأقل، مثل shop.example.com",
  "Walaa doesn't allow {hosts}. Add it in Walaa first.": "ولاء لا يسمح بـ {hosts}. أضفه في ولاء أولاً.",
  "Chrome didn't allow these sites, so nothing is recorded.": "لم يسمح Chrome بهذه المواقع، لذلك لن يُسجَّل شيء.",
  "The extension is starting again: close this panel and open it once more.":
    "الإضافة تبدأ من جديد: أغلق هذه اللوحة وافتحها مرة أخرى.",
  "Not recording.": "لا أسجّل الآن.",
  element: "العنصر",
};
let lang = "en";
function t(text, vars = {}) {
  const base = lang === "ar" && AR[text] ? AR[text] : text;
  return base.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""));
}
function applyLanguage() {
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
}

// ------------------------------------------------------------------ state
let rules = { teach: true, read: true, sites: [] };
let session = null;
let reachable = true;

const short = (s, n = 60) => {
  const v = String(s ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return v.length > n ? v.slice(0, n - 1) + "…" : v;
};
const whatOf = (s) => short(s.target?.label || s.text || s.name || t("element"), 50);

/** One step in plain words, with a tag when it matters (asks first, not kept, changes). */
function sentence(s) {
  const what = whatOf(s);
  switch (s.action) {
    case "goto":
      return { text: t("Opened {where}", { where: s.host || short(s.url) }) };
    case "click":
      return { text: t("Clicked “{what}”", { what }), tag: s.asksFirst ? ["asks", t("asks you first")] : null };
    case "fill":
      if (s.secret) return { text: t("Typed into “{what}”", { what }), tag: ["private", t("not kept")] };
      return {
        text: t("Typed “{value}” into “{what}”", { value: short(s.value, 40), what }),
        tag: typeof s.varies === "boolean" ? ["varies", t(s.varies ? "changes each time" : "always the same")] : null,
      };
    case "select":
      return {
        text: t("Chose “{value}” in “{what}”", { value: short(s.text || s.value, 40), what }),
        tag: typeof s.varies === "boolean" ? ["varies", t(s.varies ? "changes each time" : "always the same")] : null,
      };
    case "press":
      return { text: t("Pressed {key}", { key: s.key || "" }) };
    case "read":
      return { text: t("Will read “{what}”", { what: short(s.name || what, 40) }) };
    default:
      return null;
  }
}

/** The most recent value you typed that I haven't asked about yet. */
function openQuestion(steps) {
  for (let i = steps.length - 1; i >= 0; i--) {
    const s = steps[i];
    if (s.action === "navigated") continue;
    if ((s.action === "fill" || s.action === "select") && !s.secret && short(s.value) && typeof s.varies !== "boolean") return i;
    if (s.action === "fill" || s.action === "select") return -1; // answered: don't reach back further
  }
  return -1;
}

function render() {
  $("off").hidden = reachable || !!session;
  $("idle").hidden = !reachable || !!session;
  $("teachOff").hidden = rules.teach;
  $("idleForm").hidden = !rules.teach;
  $("watch").hidden = !session;
  $("stepsCard").hidden = !session;
  if (!session) {
    $("question").hidden = true;
    return;
  }
  $("saved").hidden = true;
  const paused = !!session.paused;
  $("status").className = `status ${paused ? "paused" : "watching"}`;
  $("statusText").textContent = paused ? t("Paused: I record nothing") : t("Watching you");
  $("pause").textContent = paused ? t("Continue") : t("Pause");
  $("pause").setAttribute("aria-pressed", String(paused));
  $("pause").className = paused ? "main" : "";
  $("where").textContent = t("Only on {hosts}", { hosts: session.allowedHosts.join(", ") });

  const list = $("steps");
  list.replaceChildren();
  let shown = 0;
  for (const s of session.steps) {
    const said = sentence(s);
    if (!said) continue;
    shown++;
    const li = document.createElement("li");
    const words = document.createElement("span");
    words.dir = "auto";
    words.textContent = said.text;
    li.append(words);
    if (said.tag) {
      const tag = document.createElement("span");
      tag.className = `tag ${said.tag[0]}`;
      tag.textContent = said.tag[1];
      li.append(tag);
    }
    list.append(li);
  }
  $("noSteps").hidden = shown > 0;
  $("undo").disabled = shown === 0;

  const q = openQuestion(session.steps);
  $("question").hidden = q < 0;
  if (q >= 0) {
    const s = session.steps[q];
    $("questionWhat").textContent = t("You typed “{value}” into “{what}”.", {
      value: short(s.action === "select" ? s.text || s.value : s.value, 50),
      what: whatOf(s),
    });
    $("question").dataset.index = String(q);
  }
}

function message(text) {
  $("msg").hidden = !text;
  $("msg").textContent = text || "";
}

// ------------------------------------------------------------------ start
async function load() {
  ({ lang = "en" } = await chrome.storage.local.get("lang")); // the last one Walaa said, for when it is off
  try {
    const health = await walaa("/health");
    if (health.ok) {
      lang = (await health.json()).language === "ar" ? "ar" : "en";
      await chrome.storage.local.set({ lang });
    }
    const res = await walaa("/extension/policy");
    if (!res.ok) throw new Error(String(res.status));
    rules = await res.json();
    reachable = true;
  } catch {
    const { policy } = await chrome.storage.local.get("policy");
    if (policy) rules = policy;
    reachable = false;
  }
  applyLanguage();
  ({ session } = await chrome.storage.session.get("session"));
  session = session || null;
  if (!session && reachable) await usePlan();
  render();
}

// The task you described on Walaa's Teach page fills in the form.
async function usePlan() {
  try {
    const res = await walaa("/teach");
    const plan = res.ok ? await res.json() : null;
    if (!plan || !plan.task) return;
    if (!$("task").value) $("task").value = plan.task;
    if (plan.sites?.length && !$("hosts").value) $("hosts").value = plan.sites.join(", ");
    $("planHint").hidden = false;
  } catch {
    // Walaa is off: type it yourself
  }
}

chrome.storage.session.onChanged.addListener((changes) => {
  if (!changes.session) return;
  session = changes.session.newValue || null;
  render();
});

$("retry").addEventListener("click", () => void load());

$("start").addEventListener("click", async () => {
  message("");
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
  if (!allowedHosts.length) return message(t("Add at least one site, like shop.example.com"));
  const allows = (h) => {
    const host = h.split(":")[0].replace(/^www\./, "");
    return !rules.sites.length || rules.sites.some((s) => host === s || host.endsWith("." + s));
  };
  const refused = allowedHosts.filter((h) => !allows(h));
  if (refused.length) return message(t("Walaa doesn't allow {hosts}. Add it in Walaa first.", { hosts: refused.join(", ") }));
  // Chrome asks you, once per site: nothing is recorded where you say no.
  const yes = await chrome.permissions.request({ origins: allowedHosts.flatMap(originsOf), permissions: ["webNavigation"] });
  if (!yes) return message(t("Chrome didn't allow these sites, so nothing is recorded."));
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const startUrl = tab?.url?.startsWith("http") && allowedHosts.some((h) => new URL(tab.url).host.endsWith(h)) ? tab.url : null;
  const res = await send({ kind: "walaa-start", task: $("task").value.trim(), allowedHosts, startUrl });
  if (!res.ok) return message(t(res.error || ""));
  session = res.session;
  render();
});

$("pause").addEventListener("click", async () => {
  const res = await send({ kind: "walaa-pause", paused: !session?.paused });
  if (!res.ok) message(t(res.error || ""));
});

$("undo").addEventListener("click", async () => {
  const res = await send({ kind: "walaa-undo" });
  if (!res.ok) message(t(res.error || ""));
});

for (const [id, varies] of [
  ["variesYes", true],
  ["variesNo", false],
]) {
  $(id).addEventListener("click", async () => {
    const res = await send({ kind: "walaa-varies", index: Number($("question").dataset.index), varies });
    if (!res.ok) message(t(res.error || ""));
  });
}

$("done").addEventListener("click", async () => {
  $("done").disabled = true;
  const lesson = !!session?.lessonFor;
  const res = await send({ kind: "walaa-stop" });
  $("done").disabled = false;
  if (!res.ok) return message(t(res.error || ""));
  message("");
  session = null;
  render();
  $("saved").hidden = false;
  $("savedText").textContent = res.saved
    ? t("Saved {n} steps. Back in Walaa, press Make skill.", { n: res.saved.steps })
    : lesson
      ? t("Sent to Walaa.")
      : t("Stopped watching.");
  $("openWalaa").focus();
});

$("openWalaa").addEventListener("click", async () => {
  const { server } = await connection();
  chrome.tabs.create({ url: `${server}/app/teach` });
});

load();
