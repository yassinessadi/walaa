// The Teach pages' look: the app's theme, with the design's dark values and state colors.
// Every color has a light-mode partner, so light mode keeps working.
import type { Theme } from "@mui/material";

export type Tone = "ok" | "asks" | "problem" | "idle";

const TONES: Record<Tone, { light: string; dark: string }> = {
  ok: { light: "#2E7D32", dark: "#7FD083" },
  asks: { light: "#A15C00", dark: "#FFC069" },
  problem: { light: "#C62828", dark: "#FF9A8F" },
  idle: { light: "#5B6478", dark: "#A7AEBD" },
};

/** Text (and line) in a state's color. */
export const toneColor = (tone: Tone) => (theme: Theme) => ({
  color: TONES[tone].light,
  borderColor: TONES[tone].light,
  ...theme.applyStyles("dark", { color: TONES[tone].dark, borderColor: TONES[tone].dark }),
});

/** A card: #141821 with a #262B36 line in dark mode. */
export const card = (theme: Theme) => ({
  p: { xs: 2, sm: 2.5 },
  borderRadius: "14px",
  border: "1px solid",
  borderColor: "divider",
  bgcolor: "background.paper",
  ...theme.applyStyles("dark", { bgcolor: "#141821", borderColor: "#262B36" }),
});

/** Soft text and labels. */
export const soft = (theme: Theme) => ({ color: "text.secondary", ...theme.applyStyles("dark", { color: "#C9CEDA" }) });
export const label = (theme: Theme) => ({ color: "text.secondary", ...theme.applyStyles("dark", { color: "#A7AEBD" }) });

/** Buttons at least 44 px high; the main one is #8F8FF7 with #14121F text in dark mode. */
export const big = { minHeight: 44, px: 2.25 };
export const main = (theme: Theme) => ({
  ...big,
  ...theme.applyStyles("dark", { bgcolor: "#8F8FF7", color: "#14121F", "&:hover": { bgcolor: "#A3A3FA" } }),
});

/** For the whole page: a focus you can see, and no motion when you asked for less. */
export const page = {
  "& :focus-visible": { outline: "2px solid #8F8FF7", outlineOffset: 2 },
  "@media (prefers-reduced-motion: reduce)": {
    "& *, & *::before, & *::after": { animation: "none !important", transition: "none !important" },
  },
};
