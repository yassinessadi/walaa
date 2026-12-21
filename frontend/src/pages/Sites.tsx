import LockOutlined from "@mui/icons-material/LockOutlined";
import { Box, Chip, Link, Paper, Stack, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { Link as RouterLink } from "react-router";
import { api, type SkillSummary } from "../api";
import { plural } from "../words";

function Tile({
  title,
  chip,
  children,
  dashed,
}: {
  title: string;
  chip: React.ReactNode;
  children: React.ReactNode;
  dashed?: boolean;
}) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5, borderStyle: dashed ? "dashed" : undefined }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1, gap: 1 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 600 }} noWrap>
          {title}
        </Typography>
        {chip}
      </Stack>
      {children}
    </Paper>
  );
}

/** The only sites Walaa records and acts on, and for which skills. */
export default function Sites() {
  const [skills, setSkills] = useState<SkillSummary[]>([]);
  useEffect(() => {
    api
      .skillList()
      .then(setSkills)
      .catch(() => {});
  }, []);
  const sites: Record<string, SkillSummary[]> = {};
  for (const s of skills) for (const h of s.hosts) (sites[h] ??= []).push(s);

  return (
    <Stack spacing={3} sx={{ maxWidth: 1100 }}>
      <Box>
        <Typography variant="h5">Connected sites</Typography>
        <Typography color="text.secondary">
          Walaa only records and acts on these sites, and only for the skills listed. Everything else stays hidden.
        </Typography>
      </Box>
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))" }}>
        {Object.entries(sites).map(([host, list]) => (
          <Tile key={host} title={host} chip={<Chip size="small" color="secondary" label="connected" />}>
            <Typography variant="body2" color="text.secondary">
              Used by {plural(list.length, "skill")}:
            </Typography>
            {list.slice(0, 5).map((s) => (
              <Link
                key={s.name}
                component={RouterLink}
                to={`/skills/${encodeURIComponent(s.name)}`}
                variant="body2"
                sx={{ display: "block" }}
                noWrap
              >
                {s.task}
              </Link>
            ))}
            {list.length > 5 && (
              <Link component={RouterLink} to="/skills" variant="body2">
                and {list.length - 5} more
              </Link>
            )}
          </Tile>
        ))}
        <Tile title="Every other site" chip={<Chip size="small" label="hidden" />} dashed>
          <Typography variant="body2" color="text.secondary">
            Never recorded unless you add it when you press Start watching.
          </Typography>
        </Tile>
        <Tile title="Passwords, cards, codes" chip={<Chip size="small" icon={<LockOutlined />} label="never seen" />}>
          <Typography variant="body2" color="text.secondary">
            Never recorded on any site. When a skill needs one, you type it yourself.
          </Typography>
        </Tile>
      </Box>
    </Stack>
  );
}
