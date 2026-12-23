// Chrome asks you for each site, from your click here (the Walaa page can't ask Chrome itself).
const hosts = (new URLSearchParams(location.search).get("hosts") || "").split(",").filter((h) => /^[a-z0-9.-]+(:\d+)?$/i.test(h));
const list = document.getElementById("hosts");
for (const h of hosts) list.append(Object.assign(document.createElement("li"), { textContent: h }));
document.getElementById("yes").addEventListener("click", async () => {
  const origins = hosts.map((h) => `*://${h.split(":")[0]}/*`);
  const yes = origins.length ? await chrome.permissions.request({ origins }) : false;
  document.getElementById("done").textContent = yes
    ? "Allowed. Go back to Walaa: it goes on by itself."
    : "Not allowed: Walaa compares those results by their search picture only.";
  if (yes) setTimeout(() => window.close(), 1200);
});
document.getElementById("no").addEventListener("click", () => window.close());
