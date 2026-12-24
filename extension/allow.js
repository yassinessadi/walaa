// Chrome asks you for each site, from your click here (the Walaa page can't ask Chrome itself).
const hosts = (new URLSearchParams(location.search).get("hosts") || "").split(",").filter((h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h));
const forSkill = new URLSearchParams(location.search).get("for") === "skill";
if (forSkill) {
  // Chrome's own rule: the extension works on a site only after you allow that site here.
  // Pairing with Walaa (its token) says who may talk to the extension, not which sites it may touch.
  document.title = "Allow Walaa on these sites";
  document.getElementById("title").textContent = "Let Walaa work on these sites in your Chrome?";
  document.getElementById("why").textContent =
    "To run a skill or watch you show a step, Walaa needs Chrome's permission for each site the skill uses. " +
    "It only does the skill's own steps there, and still asks you in Walaa before anything that sends, pays or deletes. " +
    "You can take it back any time from the Walaa popup.";
}
const list = document.getElementById("hosts");
for (const h of hosts) list.append(Object.assign(document.createElement("li"), { textContent: h }));
document.getElementById("yes").addEventListener("click", async () => {
  // per scheme: Chrome refuses to grant "*://" (the manifest lists https and http)
  const origins = hosts.flatMap((h) => ["https", "http"].flatMap((s) => [`${s}://${h.split(":")[0]}/*`, `${s}://*.${h.split(":")[0]}/*`]));
  let yes = false;
  try {
    yes = origins.length ? await chrome.permissions.request({ origins }) : false;
  } catch (e) {
    document.getElementById("done").textContent = `Chrome said: ${e?.message || e}`;
    return;
  }
  document.getElementById("done").textContent = yes
    ? "Allowed. Go back to Walaa: it goes on by itself."
    : forSkill
      ? "Not allowed: Walaa can't run this skill in your Chrome. Run it in Walaa's browser instead."
      : "Not allowed: Walaa compares those results by their search picture only.";
  if (yes) setTimeout(() => window.close(), 1200);
});
document.getElementById("no").addEventListener("click", () => window.close());
