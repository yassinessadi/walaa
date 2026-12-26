import AddRounded from "@mui/icons-material/AddRounded";
import DownloadOutlined from "@mui/icons-material/DownloadOutlined";
import FiberManualRecord from "@mui/icons-material/FiberManualRecord";
import LockOutlined from "@mui/icons-material/LockOutlined";
import { Alert, Box, Button, Chip, Divider, FormControlLabel, Paper, Stack, Switch, TextField, Typography } from "@mui/material";
import { useCallback, useEffect, useState } from "react";
import { api, type ExtensionPolicy, type ExtensionState } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { when } from "../../words";
import { t } from "../../i18n";
import CopyButton from "../../components/CopyButton";

const STEPS: [string, string?][] = [
  ["Download it and unzip the file: you get a folder called walaa-extension."],
  ["Open Chrome's extensions page:", "chrome://extensions"],
  ["Turn on Developer mode (top right)."],
  ["Press Load unpacked and choose the walaa-extension folder."],
  ["Pin Walaa next to the address bar. Its dot turns green here once it is connected."],
];

/** The Chrome extension as a store item: get it, see it is connected, choose what it may do and where. */
export default function ExtensionCard() {
  const say = useNotify();
  const [s, setS] = useState<ExtensionState | null>(null);
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .extension()
      .then(setS)
      .catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const timer = setInterval(load, 10_000); // the extension says hello every two minutes
    return () => clearInterval(timer);
  }, [load]);

  async function change(p: Partial<ExtensionPolicy>) {
    setBusy(true);
    try {
      setS(await api.setExtensionPolicy(p));
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }

  if (!s) return null;
  const p = s.policy;
  const addSite = () => {
    const v = site.trim();
    if (!v) return;
    void change({ sites: [...p.sites, v] }).then(() => setSite(""));
  };
  const state = s.connected
    ? { color: "success" as const, label: `Connected · v${s.installed}` }
    : s.installed
      ? {
          color: "default" as const,
          label: t("Last seen {v}", { v: s.lastSeen ? when(new Date(s.lastSeen * 1000).toISOString()) : "" }),
        }
      : { color: "default" as const, label: t("Not installed yet") };

  return (
    <Paper variant="outlined" sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 3 }}>
      <Stack direction={{ xs: "column", sm: "row" }} spacing={2} sx={{ alignItems: { sm: "center" } }}>
        <Box
          sx={{
            width: 52,
            height: 52,
            borderRadius: "50%",
            flexShrink: 0,
            background: "radial-gradient(circle at 34% 30%, #fff 0, #c9c2ff 22%, #5b4bff 62%, #2a1fb8 100%)",
            boxShadow: "0 6px 18px rgba(91,75,255,.35)",
          }}
        />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 0.5 }}>
            <Typography variant="h6">{t("Chrome extension")}</Typography>
            <Chip
              size="small"
              variant="outlined"
              color={state.color}
              icon={<FiberManualRecord sx={{ fontSize: "10px !important" }} />}
              label={state.label}
            />
            {s.version && <Chip size="small" label={`v${s.version} here`} />}
          </Stack>
          <Typography variant="body2" color="text.secondary">
            {t(
              "Show Walaa a task once on a site, or hand it the page you are on. Two locks: here you choose what it may do and where; Chrome asks you for each site in the extension's popup, and nothing is allowed until you say yes.",
            )}
          </Typography>
        </Box>
        <Button
          variant="contained"
          disableElevation
          startIcon={<DownloadOutlined />}
          href={api.extensionDownload}
          disabled={!s.available}
          sx={{ flexShrink: 0 }}
        >
          {s.outdated ? t("Update to v{version}", { version: s.version }) : t("Download")}
        </Button>
      </Stack>

      {!s.available && (
        <Alert severity="info" sx={{ mt: 2 }}>
          {t("The extension isn't part of this install: take the extension folder from the Walaa repository.")}
        </Alert>
      )}
      {s.paired && (
        <Alert
          severity={s.id && s.id !== s.paired ? "warning" : "info"}
          sx={{ mt: 2 }}
          action={
            <Button
              size="small"
              onClick={() =>
                api
                  .unpairExtension()
                  .then(() => say(t("Unpaired. The next Chrome with Walaa's extension is paired.")))
                  .then(load)
                  .catch((err) => say(messageOf(err), true))
              }
            >
              {t("Unpair")}
            </Button>
          }
        >
          {s.id && s.id !== s.paired
            ? t("Skills run in another Chrome than the one that said hello last. Unpair it to use this one.")
            : t("This Chrome is paired: it is the only one that runs your skills, in Walaa's tab group.")}
        </Alert>
      )}
      {s.outdated && (
        <Alert severity="warning" sx={{ mt: 2 }}>
          {t(
            "Chrome runs v{installed}; this Walaa has v{version}. Download it, unzip it over the old folder, then press the reload arrow on Walaa in chrome://extensions.",
            { installed: s.installed, version: s.version },
          )}
        </Alert>
      )}

      <Divider sx={{ my: 2 }} />
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr", md: "1fr 1fr" }, gap: 3 }}>
        <Box>
          <Typography variant="subtitle2" gutterBottom>
            {s.installed ? t("Install it in another Chrome") : t("Install it (two minutes)")}
          </Typography>
          <Stack component="ol" spacing={1} sx={{ m: 0, pl: 0, listStyle: "none" }}>
            {STEPS.map(([text, copy], i) => (
              <Stack component="li" key={i} direction="row" spacing={1.25} sx={{ alignItems: "flex-start" }}>
                <Box
                  sx={{
                    width: 22,
                    height: 22,
                    flexShrink: 0,
                    borderRadius: "50%",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 12,
                    fontWeight: 700,
                    color: "primary.main",
                    bgcolor: "action.selected",
                  }}
                >
                  {i + 1}
                </Box>
                <Box sx={{ pt: 0.15 }}>
                  <Typography variant="body2">{text}</Typography>
                  {copy && (
                    <Stack direction="row" sx={{ alignItems: "center" }}>
                      <Typography variant="body2" className="mono" sx={{ color: "primary.main" }}>
                        {copy}
                      </Typography>
                      <CopyButton
                        small
                        text={copy}
                        title={t("Copy: Chrome opens it only when you paste it in the address bar")}
                        done={t("Copied: paste it in Chrome")}
                        onDone={say}
                      />
                    </Stack>
                  )}
                </Box>
              </Stack>
            ))}
          </Stack>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mt: 1.5 }}>
            {t("On the Chrome Web Store later: the package and its listing are ready (walaa extension pack).")}
          </Typography>
        </Box>

        <Box>
          <Typography variant="subtitle2" gutterBottom>
            {t("What it may do")}
          </Typography>
          <Stack>
            <FormControlLabel
              control={<Switch checked={p.teach} disabled={busy} onChange={(e) => change({ teach: e.target.checked })} />}
              label={
                <Box>
                  <Typography variant="body2">{t("Teach by recording")}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("Record a task you show it, only while you record")}
                  </Typography>
                </Box>
              }
            />
            <FormControlLabel
              sx={{ mt: 0.5 }}
              control={<Switch checked={p.read} disabled={busy} onChange={(e) => change({ read: e.target.checked })} />}
              label={
                <Box>
                  <Typography variant="body2">{t("Read the page you're on")}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {t("Only when you press Read this page in its popup")}
                  </Typography>
                </Box>
              }
            />
          </Stack>

          <Typography variant="subtitle2" sx={{ mt: 2 }}>
            {t("Where")}
          </Typography>
          <Typography variant="caption" color="text.secondary" component="p" sx={{ mb: 1 }}>
            {p.sites.length
              ? t("Only these sites (and their subdomains). Chrome still asks you for each one.")
              : t("Any site you allow in Chrome. Add sites to keep it to those.")}
          </Typography>
          <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.75, mb: 1 }}>
            {p.sites.map((h) => (
              <Chip
                key={h}
                label={h}
                size="small"
                disabled={busy}
                onDelete={() => change({ sites: p.sites.filter((x) => x !== h) })}
              />
            ))}
          </Stack>
          <Stack direction="row" spacing={1}>
            <TextField
              size="small"
              placeholder="shop.com"
              value={site}
              onChange={(e) => setSite(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && addSite()}
              sx={{ flex: 1 }}
            />
            <Button startIcon={<AddRounded />} disabled={busy || !site.trim()} onClick={addSite}>
              {t("Add")}
            </Button>
          </Stack>
          {s.granted.length > 0 && (
            <Stack direction="row" spacing={0.75} sx={{ mt: 1.5, alignItems: "center", flexWrap: "wrap", rowGap: 0.75 }}>
              <LockOutlined sx={{ fontSize: 16, color: "text.secondary" }} />
              <Typography variant="caption" color="text.secondary">
                {t("Chrome allows:")}
              </Typography>
              {s.granted.map((h) => (
                <Chip key={h} label={h} size="small" variant="outlined" />
              ))}
            </Stack>
          )}
        </Box>
      </Box>
    </Paper>
  );
}
