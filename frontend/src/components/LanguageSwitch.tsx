import { ToggleButton, ToggleButtonGroup, type SxProps, type Theme } from "@mui/material";
import { useState } from "react";
import { api } from "../api";
import { LANGS, lang, setLang, t, type Lang } from "../i18n";
import { messageOf, useNotify } from "../notify";

/** English or العربية: a setting of Walaa (owner only), used by the app, the server and Telegram. */
export default function LanguageSwitch({ sx }: { sx?: SxProps<Theme> }) {
  const say = useNotify();
  const [busy, setBusy] = useState(false);
  async function choose(l: Lang) {
    setBusy(true);
    try {
      await api.setLanguage(l);
      setLang(l);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <ToggleButtonGroup
      size="small"
      exclusive
      value={lang()}
      disabled={busy}
      onChange={(_, v: Lang | null) => v && void choose(v)}
      aria-label={t("Language")}
      sx={[{ "& .MuiToggleButton-root": { py: 0.25, px: 1.25, textTransform: "none" } }, ...(Array.isArray(sx) ? sx : [sx])]}
    >
      {LANGS.map((l) => (
        <ToggleButton key={l.value} value={l.value} lang={l.value}>
          {l.label}
        </ToggleButton>
      ))}
    </ToggleButtonGroup>
  );
}
