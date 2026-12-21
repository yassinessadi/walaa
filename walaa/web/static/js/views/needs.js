// ================================================================== NEEDS YOU

VIEWS.needs = {
  live: true,
  render() {
    return [
      el(
        "div",
        {},
        el("h1", {}, "Needs you"),
        el(
          "p",
          { class: "muted" },
          "Steps that wait for your OK: sending, paying, deleting, publishing, and anything you asked to check first.",
        ),
      ),
      S.pending.length
        ? S.pending.map((a) => needsCard(a))
        : emptyState(
            "Nothing is waiting for you",
            "When a step needs your OK, it shows up here (and in Telegram, if you connected it).",
          ),
    ];
  },
};
