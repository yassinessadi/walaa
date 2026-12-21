// ================================================================== polling

function updateChrome() {
  const badge = $("needsBadge");
  badge.hidden = !S.pending.length;
  badge.textContent = S.pending.length;
  $("logoOrb").className = "orb orb-sm" + (S.pending.length ? " waiting" : S.active ? " busy" : "");
  document.title = S.pending.length ? `(${S.pending.length}) Walaa needs you` : "Walaa";
}

let lastLive = "";
async function pollLive() {
  try {
    const [pending, active, watch] = await Promise.all([api("/approvals"), api("/runs/active"), api("/watch")]);
    const wasActive = !!S.active;
    const sig = JSON.stringify([pending.map((p) => p.id), active && active.lines.length, !!active]);
    S.pending = pending;
    S.active = active;
    const watchChanged = JSON.stringify(watch) !== JSON.stringify(S.watch);
    S.watch = watch;
    if (watchChanged) renderWatch();
    if (wasActive && !active) await pollSlow();
    else if (sig !== lastLive) render();
    lastLive = sig;
    updateChrome();
    S.offline = 0;
    $("offline").hidden = true;
  } catch {
    S.offline += 1; // after two misses, say so: the server may be stopped
    if (S.offline >= 2) $("offline").hidden = false;
  }
}

async function pollSlow() {
  try {
    const [health, skills, recordings, schedules, runs, overview, insights, finds, settings, blocs] = await Promise.all([
      api("/health"),
      api("/skills"),
      api("/recordings"),
      api("/schedules"),
      api("/runs?limit=40"),
      api("/overview"),
      api("/insights"),
      api("/finds"),
      api("/settings"),
      api("/blocs"),
    ]);
    S.settings = settings;
    Object.assign(S, {
      aiReady: !!health.aiReady,
      canSearch: !!health.canSearch,
      aiName: health.providerLabel || "the AI",
      aiLocal: health.provider === "local",
      skills,
      recordings,
      schedules: schedules.schedules,
      runs,
      overview,
      insights,
      finds,
      blocs,
    });
    render();
    updateChrome();
  } catch {
    // keep what we have
  }
}

pollSlow().then(() => {
  route();
  pollLive();
});
setInterval(pollLive, 2000);
setInterval(pollSlow, 15000);
