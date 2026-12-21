// Light / dark mode. Loaded in <head> (not deferred) so the page never flashes the wrong colors.
// "auto" follows Windows' setting. The choice is a display preference, kept in this browser only.
const THEME_KEY = "walaa-theme";
const THEMES = { auto: "Auto", light: "Light", dark: "Dark" };
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const ICONS = {
  sun: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
  moon: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>',
};

function themeChoice() {
  const c = localStorage.getItem(THEME_KEY);
  return c in THEMES ? c : "auto";
}

function applyTheme() {
  const c = themeChoice();
  document.documentElement.dataset.theme = c === "auto" ? (darkQuery.matches ? "dark" : "light") : c;
  const btn = document.getElementById("themeBtn");
  if (btn) {
    const dark = document.documentElement.dataset.theme === "dark";
    btn.innerHTML = dark ? ICONS.sun : ICONS.moon; // fixed markup from this file, never user text
    btn.title = dark ? "Use light mode" : "Use dark mode";
    btn.setAttribute("aria-label", btn.title);
  }
}

function setTheme(choice) {
  localStorage.setItem(THEME_KEY, choice);
  applyTheme();
}

darkQuery.addEventListener("change", applyTheme);
applyTheme();
document.addEventListener("DOMContentLoaded", () => {
  const btn = document.getElementById("themeBtn");
  btn.addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark"));
  applyTheme();
});
