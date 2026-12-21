// ================================================================== WATCH MODE (screen 2)

let watchTimer;
function renderWatch() {
  const w = S.watch;
  const box = $("watch");
  if (!w || S.watchHiddenFor === w.startedAt) {
    box.hidden = true;
    clearInterval(watchTimer);
    return;
  }
  const runNo = S.recordings.filter((r) => (r.task || "").toLowerCase() === (w.task || "").toLowerCase()).length + 1;
  const timer = el("span", { class: "timer" });
  const tick = () => {
    const s = Math.max(0, Math.floor((Date.now() - new Date(w.startedAt).getTime()) / 1000));
    timer.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  };
  tick();
  clearInterval(watchTimer);
  watchTimer = setInterval(tick, 1000);
  const steps = w.steps || [];
  box.replaceChildren(
    el(
      "div",
      { class: "watch-top" },
      el(
        "div",
        { class: "row" },
        el(
          "span",
          { class: "watch-pill" },
          el("span", { class: "rec-dot" }),
          `Watching only ${w.allowedHosts.join(" and ")}`,
          timer,
        ),
        el("span", { class: "muted small" }, "When you finish, press “Done, I finished” in the Walaa icon."),
      ),
      el(
        "div",
        { class: "row" },
        el("span", { class: "mono muted" }, `Run ${runNo} of ${Math.max(2, runNo)}`),
        el(
          "button",
          {
            class: "ghost",
            onclick: () => {
              S.watchHiddenFor = w.startedAt;
              renderWatch();
            },
          },
          "Hide",
        ),
      ),
    ),
    el("h1", {}, w.task || "Watching"),
    el(
      "div",
      { class: "watch-grid" },
      el(
        "div",
        { class: "stack" },
        el("h2", {}, "What I can see right now"),
        el(
          "div",
          { class: "tiles" },
          w.allowedHosts.map((h) =>
            el("div", { class: "tile learning" }, el("b", {}, h), el("span", { class: "chip violet" }, "Learning")),
          ),
          el("div", { class: "tile hidden-app" }, el("b", {}, "Other sites and apps"), el("span", { class: "small" }, "hidden")),
          el(
            "div",
            { class: "tile never" },
            el("b", {}, "🔒 Passwords, cards, bank"),
            el("span", { class: "small" }, "never seen"),
          ),
        ),
      ),
      el(
        "div",
        { class: "stack" },
        el("h2", {}, "Steps I've learned"),
        steps.length
          ? el(
              "ol",
              { class: "live" },
              steps.map((st, i) =>
                el(
                  "li",
                  { class: i === steps.length - 1 ? "current" : "" },
                  el("span", { class: "check" }, "✓"),
                  el(
                    "span",
                    {},
                    st.text,
                    st.private
                      ? el("span", { class: "muted small" }, " (private, not saved)")
                      : st.value
                        ? [" ", el("span", { class: "var" }, st.value)]
                        : null,
                  ),
                ),
              ),
            )
          : el("p", { class: "muted" }, "Do the first step of the task. I'll list each one here as I see it."),
      ),
    ),
  );
  box.hidden = false;
}
