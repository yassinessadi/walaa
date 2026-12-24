import AddCircleOutlineOutlined from "@mui/icons-material/AddCircleOutlineOutlined";
import ArticleOutlined from "@mui/icons-material/ArticleOutlined";
import FiberManualRecordRounded from "@mui/icons-material/FiberManualRecordRounded";
import LockOutlined from "@mui/icons-material/LockOutlined";
import LoginOutlined from "@mui/icons-material/LoginOutlined";
import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import PublicOffOutlined from "@mui/icons-material/PublicOffOutlined";
import ScheduleOutlined from "@mui/icons-material/ScheduleOutlined";
import SearchRounded from "@mui/icons-material/SearchRounded";
import VideocamOutlined from "@mui/icons-material/VideocamOutlined";
import {
  Alert,
  Box,
  Button,
  Card,
  Chip,
  CircularProgress,
  Divider,
  IconButton,
  InputAdornment,
  LinearProgress,
  Link,
  List,
  ListItemButton,
  ListItemText,
  Paper,
  Stack,
  TextField,
  Tooltip,
  Typography,
} from "@mui/material";
import { useEffect, useMemo, useState } from "react";
import { Link as RouterLink, useNavigate } from "react-router";
import { api, type GivenPage, type Recording, type Schedule, type SkillSummary } from "../api";
import { messageOf, useNotify } from "../notify";
import { plural, when } from "../words";
import { hueOf } from "./tools/parts";
import { t } from "../i18n";

interface Site {
  host: string;
  skills: SkillSummary[];
  recordings: Recording[];
  pages: GivenPage[];
  scheduled: number;
  runs: number;
  done: number;
  lastAt: string | null;
  lastStatus: string | null;
}

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};

/** A letter in the site's color (no icon is fetched from the site: opening this page contacts no one). */
function SiteMark({ host, size = 44 }: { host: string; size?: number }) {
  const c = hueOf(host);
  const letter = host.replace(/^www\./, "")[0]?.toUpperCase() ?? "?";
  return (
    <Box
      sx={{
        width: size,
        height: size,
        borderRadius: 2.5,
        flexShrink: 0,
        display: "grid",
        placeItems: "center",
        fontWeight: 800,
        fontSize: size * 0.45,
        color: "#fff",
        background: `linear-gradient(135deg, ${c}, color-mix(in srgb, ${c} 60%, #000))`,
      }}
    >
      {letter}
    </Box>
  );
}

function SiteCard({ site, onSignIn }: { site: Site; onSignIn: (host: string) => void }) {
  const navigate = useNavigate();
  const rate = site.runs ? Math.round((100 * site.done) / site.runs) : null;
  return (
    <Card
      variant="outlined"
      sx={{ p: 2, display: "flex", flexDirection: "column", gap: 1.5, "&:hover": { borderColor: "primary.main" } }}
    >
      <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
        <SiteMark host={site.host} />
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography sx={{ fontWeight: 700 }} noWrap>
            {site.host.replace(/^www\./, "")}
          </Typography>
          <Typography variant="caption" color="text.secondary">
            {site.lastAt
              ? t("last run {when}{v}", { when: when(site.lastAt), v: site.lastStatus ? ` · ${site.lastStatus}` : "" })
              : t("not run yet")}
          </Typography>
        </Box>
        <Tooltip title={t("Open the site")}>
          <IconButton component="a" href={`https://${site.host}`} target="_blank" rel="noopener">
            <OpenInNewOutlined fontSize="small" />
          </IconButton>
        </Tooltip>
      </Stack>
      <Stack direction="row" spacing={0.75} sx={{ flexWrap: "wrap", rowGap: 0.75 }}>
        <Chip size="small" color="primary" label={plural(site.skills.length, "skill")} />
        {site.scheduled > 0 && (
          <Chip size="small" variant="outlined" icon={<ScheduleOutlined />} label={`${site.scheduled} on a schedule`} />
        )}
        {site.recordings.length > 0 && (
          <Chip size="small" variant="outlined" icon={<VideocamOutlined />} label={plural(site.recordings.length, "recording")} />
        )}
        {site.pages.length > 0 && (
          <Chip size="small" variant="outlined" icon={<ArticleOutlined />} label={plural(site.pages.length, "page") + " read"} />
        )}
      </Stack>
      {rate !== null && (
        <Box>
          <Stack direction="row" sx={{ justifyContent: "space-between" }}>
            <Typography variant="caption" color="text.secondary">
              {plural(site.runs, "run")}
            </Typography>
            <Typography variant="caption" sx={{ fontWeight: 700 }}>
              {t("{rate}% went well", { rate: rate })}
            </Typography>
          </Stack>
          <LinearProgress
            variant="determinate"
            value={rate}
            color={rate >= 80 ? "success" : rate >= 50 ? "warning" : "error"}
            sx={{ height: 6, borderRadius: 3 }}
          />
        </Box>
      )}
      {site.skills.length > 0 && (
        <List dense disablePadding sx={{ mx: -1 }}>
          {site.skills.slice(0, 4).map((s) => (
            <ListItemButton
              key={s.name}
              component={RouterLink}
              to={`/skills/${encodeURIComponent(s.name)}`}
              sx={{ borderRadius: 1.5, py: 0.25 }}
            >
              <FiberManualRecordRounded
                sx={{
                  fontSize: 10,
                  mr: 1,
                  color: s.record.lastStatus === "failed" ? "error.main" : s.record.total ? "success.main" : "text.disabled",
                }}
              />
              <ListItemText primary={s.task} slotProps={{ primary: { variant: "body2", noWrap: true } }} />
            </ListItemButton>
          ))}
          {site.skills.length > 4 && (
            <Link component={RouterLink} to="/skills" variant="body2" sx={{ pl: 1 }}>
              and {site.skills.length - 4} more
            </Link>
          )}
        </List>
      )}
      <Box sx={{ flex: 1 }} />
      <Divider />
      <Stack direction="row" spacing={1}>
        <Button
          size="small"
          startIcon={<AddCircleOutlineOutlined />}
          onClick={() => navigate("/teach", { state: { hosts: [site.host] } })}
        >
          {t("Teach a task here")}
        </Button>
        <Button size="small" startIcon={<LoginOutlined />} onClick={() => onSignIn(site.host)}>
          {t("Sign in")}
        </Button>
      </Stack>
    </Card>
  );
}

/** The sites Walaa records and acts on: what it does on each, how it went, and the rules that keep the rest private.
 * Shown in Tools & store → Sites & extension (/tools/sites), under the Chrome extension card. */
export default function Sites() {
  const say = useNotify();
  const [skills, setSkills] = useState<SkillSummary[] | null>(null);
  const [recordings, setRecordings] = useState<Recording[]>([]);
  const [pages, setPages] = useState<GivenPage[]>([]);
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [query, setQuery] = useState("");
  const [signInUrl, setSignInUrl] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api
      .skillList()
      .then(setSkills)
      .catch((err) => setError(messageOf(err)));
    api
      .recordings()
      .then(setRecordings)
      .catch(() => {});
    api
      .pages()
      .then(setPages)
      .catch(() => {});
    api
      .schedules()
      .then((r) => setSchedules(r.schedules))
      .catch(() => {});
  }, []);

  const sites = useMemo(() => {
    const out = new Map<string, Site>();
    const site = (host: string) => {
      if (!out.has(host))
        out.set(host, {
          host,
          skills: [],
          recordings: [],
          pages: [],
          scheduled: 0,
          runs: 0,
          done: 0,
          lastAt: null,
          lastStatus: null,
        });
      return out.get(host)!;
    };
    for (const s of skills ?? [])
      for (const h of s.hosts) {
        const x = site(h);
        x.skills.push(s);
        x.runs += s.record.total;
        x.done += s.record.done ?? 0;
        x.scheduled += schedules.filter((e) => e.skill === s.name).length;
        if (s.record.lastAt && (!x.lastAt || s.record.lastAt > x.lastAt)) {
          x.lastAt = s.record.lastAt;
          x.lastStatus = s.record.lastStatus;
        }
      }
    for (const r of recordings) for (const h of r.hosts) site(h).recordings.push(r);
    for (const p of pages) {
      const h = hostOf(p.url);
      if (out.has(h)) out.get(h)!.pages.push(p);
    }
    return [...out.values()].sort((a, b) => b.skills.length - a.skills.length || (b.lastAt ?? "").localeCompare(a.lastAt ?? ""));
  }, [skills, recordings, pages, schedules]);

  const shown = sites.filter((s) => s.host.includes(query.trim().toLowerCase()));
  const signIn = async (target: string) => {
    const url = /^https?:\/\//.test(target) ? target : `https://${target}`;
    try {
      await api.signIn(url);
      say(t("Walaa's browser is opening: sign in yourself, then close its window."));
    } catch (err) {
      say(messageOf(err), true);
    }
  };
  const totalRuns = sites.reduce((n, s) => n + s.runs, 0);

  if (error) return <Alert severity="error">{error}</Alert>;
  return (
    <Stack spacing={2.5}>
      <Box>
        <Stack direction="row" spacing={1} sx={{ alignItems: "center", flexWrap: "wrap", rowGap: 1 }}>
          <Typography variant="h6" sx={{ mr: 1 }}>
            {t("Your sites")}
          </Typography>
          <Chip size="small" label={plural(sites.length, "site")} />
          <Chip size="small" variant="outlined" label={plural(skills?.length ?? 0, "skill")} />
          <Chip size="small" variant="outlined" label={plural(totalRuns, "run")} />
        </Stack>
        <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5, maxWidth: 760 }}>
          {t("Walaa records and acts only on these sites, and only for the skills you taught it. Every other site stays hidden.")}
        </Typography>
      </Box>

      <Box
        sx={{
          display: "grid",
          gap: 3,
          gridTemplateColumns: { xs: "minmax(0, 1fr)", lg: "minmax(0, 1fr) 340px" },
          alignItems: "start",
        }}
      >
        <Stack spacing={2}>
          <TextField
            size="small"
            placeholder={t("Search sites…")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            sx={{ maxWidth: 360 }}
            slotProps={{
              input: {
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchRounded fontSize="small" />
                  </InputAdornment>
                ),
              },
            }}
          />
          {!skills ? (
            <CircularProgress />
          ) : shown.length ? (
            <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))" }}>
              {shown.map((s) => (
                <SiteCard key={s.host} site={s} onSignIn={signIn} />
              ))}
            </Box>
          ) : (
            <Paper variant="outlined" sx={{ p: 4, textAlign: "center", borderStyle: "dashed" }}>
              <Typography sx={{ fontWeight: 600 }}>{query ? t("No site matches.") : t("No connected site yet.")}</Typography>
              <Typography color="text.secondary" sx={{ mb: 2 }}>
                {t("Teach Walaa a task: the sites you use while it watches become connected.")}
              </Typography>
              <Button variant="contained" component={RouterLink} to="/teach" startIcon={<AddCircleOutlineOutlined />}>
                {t("Teach a task")}
              </Button>
            </Paper>
          )}
        </Stack>

        <Stack spacing={2}>
          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Stack direction="row" spacing={1} sx={{ alignItems: "center", mb: 1 }}>
              <LoginOutlined color="primary" />
              <Typography variant="h6">{t("Sign in to a site")}</Typography>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              {t(
                "Skills run in Walaa's own browser. Sign in there once and they stay signed in. You type your password yourself: Walaa never sees it or keeps it.",
              )}
            </Typography>
            <Stack
              component="form"
              direction="row"
              spacing={1}
              onSubmit={(e) => {
                e.preventDefault();
                if (signInUrl.trim()) void signIn(signInUrl.trim());
              }}
            >
              <TextField
                size="small"
                fullWidth
                placeholder="https://shop.example.com"
                value={signInUrl}
                onChange={(e) => setSignInUrl(e.target.value)}
              />
              <Button type="submit" variant="contained" disableElevation>
                {t("Open")}
              </Button>
            </Stack>
          </Paper>
          <Paper variant="outlined" sx={{ p: 2.5 }}>
            <Typography variant="h6" gutterBottom>
              {t("What stays private")}
            </Typography>
            <Stack spacing={1.5}>
              <Stack direction="row" spacing={1.5}>
                <PublicOffOutlined color="action" />
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("Every other site")}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t("Never recorded, unless you add it yourself when you press Start watching.")}
                  </Typography>
                </Box>
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <LockOutlined color="action" />
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("Passwords, cards, codes")}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t("Never recorded on any site. When a skill needs one, you type it yourself.")}
                  </Typography>
                </Box>
              </Stack>
              <Stack direction="row" spacing={1.5}>
                <VideocamOutlined color="action" />
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 600 }}>
                    {t("You always know")}
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    {t("While the extension watches, this app turns dark with a timer.")}
                  </Typography>
                </Box>
              </Stack>
            </Stack>
          </Paper>
        </Stack>
      </Box>
    </Stack>
  );
}
