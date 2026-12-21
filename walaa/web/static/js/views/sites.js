// ================================================================== CONNECTED SITES

VIEWS.sites = {
  live: true,
  render() {
    const sites = {};
    for (const s of S.skills) for (const h of s.hosts || []) (sites[h] = sites[h] || []).push(s);
    return [
      el(
        "div",
        {},
        el("h1", {}, "Connected sites"),
        el(
          "p",
          { class: "muted" },
          "Walaa only records and acts on these sites, and only for the skills listed. Everything else stays hidden.",
        ),
      ),
      el(
        "div",
        { class: "tiles" },
        Object.entries(sites).map(([host, skills]) =>
          el(
            "div",
            { class: "card" },
            el(
              "div",
              { class: "card-head" },
              el("h3", { class: "clamp-1" }, host),
              el("span", { class: "chip violet" }, "connected"),
            ),
            el("p", { class: "muted small" }, `Used by ${plural(skills.length, "skill")}:`),
            el(
              "ul",
              { class: "plain small" },
              skills
                .slice(0, 5)
                .map((s) => el("li", { class: "clamp-1" }, el("a", { href: `#skill/${encodeURIComponent(s.name)}` }, s.task))),
            ),
            skills.length > 5 ? el("a", { class: "link small", href: "#skills" }, `and ${skills.length - 5} more`) : null,
          ),
        ),
        el(
          "div",
          { class: "card dashed" },
          el("div", { class: "card-head" }, el("h3", {}, "Every other site"), el("span", { class: "chip" }, "hidden")),
          el("p", { class: "muted small" }, "Never recorded unless you add it when you press Start watching."),
        ),
        el(
          "div",
          { class: "card" },
          el(
            "div",
            { class: "card-head" },
            el("h3", {}, "Passwords, cards, codes"),
            el("span", { class: "chip dark" }, "🔒 never seen"),
          ),
          el("p", { class: "muted small" }, "Never recorded on any site. When a skill needs one, you type it yourself."),
        ),
      ),
    ];
  },
};
