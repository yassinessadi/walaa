import createCache from "@emotion/cache";
import { CacheProvider } from "@emotion/react";
import { CssBaseline, ThemeProvider } from "@mui/material";
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router";
import rtlPlugin from "stylis-plugin-rtl";
import App from "./App";
import "./fonts/fonts.css";
import { isRtl, useLang } from "./i18n";
import { NotifyProvider } from "./notify";
import { themeFor } from "./theme";

// Arabic flips every style from left to right (stylis-plugin-rtl): margins, paddings, borders, positions.
const ltrCache = createCache({ key: "mui" });
const rtlCache = createCache({ key: "muirtl", stylisPlugins: [rtlPlugin] });

/** The app in the chosen language and direction; it renders again when the language changes. */
function Root() {
  const lang = useLang();
  const rtl = isRtl(lang);
  const theme = useMemo(() => themeFor(rtl ? "rtl" : "ltr"), [rtl]);
  return (
    <CacheProvider value={rtl ? rtlCache : ltrCache}>
      <ThemeProvider theme={theme} defaultMode="system">
        <CssBaseline />
        <NotifyProvider>
          <BrowserRouter basename="/app">
            <App key={lang} />
          </BrowserRouter>
        </NotifyProvider>
      </ThemeProvider>
    </CacheProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
