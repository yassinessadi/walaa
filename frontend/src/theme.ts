import { createTheme } from "@mui/material";

const HEADINGS = "'Space Grotesk', Inter, 'Segoe UI', system-ui, sans-serif";

/** Walaa's look: one theme with a light and a dark scheme. CSS variables let the
 *  editor's own stylesheet use the same colors (var(--mui-palette-...)).
 *  direction "rtl" for Arabic: MUI then lays everything out from the right. */
export const themeFor = (direction: "ltr" | "rtl") =>
  createTheme({
    direction,
    cssVariables: { colorSchemeSelector: "class" },
    colorSchemes: {
      light: {
        palette: {
          primary: { main: "#5b5bd6" },
          secondary: { main: "#0d9488" },
          background: { default: "#f5f6fa", paper: "#ffffff" },
          divider: "rgba(15, 23, 42, 0.09)",
          text: { primary: "#0f172a", secondary: "#5b6478" },
        },
      },
      dark: {
        palette: {
          primary: { main: "#8f8ff7" },
          secondary: { main: "#2dd4bf" },
          background: { default: "#0c0e14", paper: "#141821" },
          divider: "rgba(226, 232, 240, 0.09)",
        },
      },
    },
    shape: { borderRadius: 10 },
    typography: {
      fontFamily: "Inter, 'Segoe UI', system-ui, sans-serif",
      h4: { fontFamily: HEADINGS, letterSpacing: "-0.02em" },
      h5: { fontFamily: HEADINGS, fontWeight: 700, letterSpacing: "-0.01em" },
      h6: { fontFamily: HEADINGS, fontWeight: 650, fontSize: "1.1rem" },
      button: { textTransform: "none", fontWeight: 600 },
    },
    components: {
      MuiPaper: {
        styleOverrides: {
          outlined: { borderRadius: 14 },
        },
      },
      MuiCard: {
        styleOverrides: { root: { borderRadius: 14 } },
      },
      MuiButton: {
        styleOverrides: { root: { borderRadius: 10 } },
      },
      MuiChip: {
        styleOverrides: { root: { fontWeight: 600 } },
      },
      MuiTab: {
        styleOverrides: { root: { textTransform: "none", fontWeight: 600, minHeight: 44 } },
      },
      MuiTabs: {
        styleOverrides: { root: { minHeight: 44 } },
      },
      MuiTooltip: {
        defaultProps: { arrow: true },
      },
      MuiAlert: {
        styleOverrides: { root: { borderRadius: 12 } },
      },
    },
  });

export const theme = themeFor("ltr");
