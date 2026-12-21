import { createTheme } from "@mui/material";

/** Walaa's look: one theme with a light and a dark scheme. CSS variables let the
 *  editor's own stylesheet use the same colors (var(--mui-palette-...)). */
export const theme = createTheme({
  cssVariables: { colorSchemeSelector: "class" },
  colorSchemes: {
    light: {
      palette: {
        primary: { main: "#4f46e5" },
        background: { default: "#f6f7fb", paper: "#ffffff" },
      },
    },
    dark: {
      palette: {
        primary: { main: "#8b8cf8" },
        background: { default: "#0f1117", paper: "#171a22" },
      },
    },
  },
  shape: { borderRadius: 8 },
  typography: {
    fontFamily: 'Inter, "Segoe UI", system-ui, sans-serif',
    button: { textTransform: "none", fontWeight: 600 },
  },
});
