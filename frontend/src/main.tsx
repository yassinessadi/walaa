import { CssBaseline, ThemeProvider } from "@mui/material";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import App from "./App";
import "./fonts/fonts.css";
import { NotifyProvider } from "./notify";
import { theme } from "./theme";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider theme={theme} defaultMode="system">
      <CssBaseline />
      <NotifyProvider>
        <BrowserRouter basename="/app">
          <App />
        </BrowserRouter>
      </NotifyProvider>
    </ThemeProvider>
  </StrictMode>,
);
