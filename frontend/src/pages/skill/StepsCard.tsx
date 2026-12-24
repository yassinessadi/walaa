import LockOutlined from "@mui/icons-material/LockOutlined";
import { Box, Button, Chip, Paper, Stack, Switch, Tooltip, Typography } from "@mui/material";
import { useState } from "react";
import { api, type Skill, type SkillStep } from "../../api";
import { messageOf, useNotify } from "../../notify";
import { t } from "../../i18n";

function StepText({ st }: { st: SkillStep }) {
  const variable = (v: string) => /^\{\{(\w+)\}\}$/.exec(v)?.[1];
  const valueVar = st.value ? variable(st.value) : undefined;
  const urlVar = st.url ? variable(st.url) : undefined;
  return (
    <Box component="span">
      {st.description}
      {st.value &&
        (valueVar ? (
          <Chip size="small" color="secondary" variant="outlined" label={valueVar} sx={{ ml: 1 }} />
        ) : (
          <Box component="code" sx={{ ml: 1, px: 0.5, borderRadius: 0.5, bgcolor: "action.hover", fontSize: 13 }}>
            {st.value}
          </Box>
        ))}
      {urlVar && <Chip size="small" color="secondary" variant="outlined" label={urlVar} sx={{ ml: 1 }} />}
      {!!st.pick && (
        <Tooltip title={t("Whatever is in that place of the list on the day")}>
          <Chip size="small" label={t("changes each time")} sx={{ ml: 1 }} />
        </Tooltip>
      )}
      {st.action === "read" && st.name && (
        <>
          {" → "}
          <Chip size="small" color="secondary" variant="outlined" label={st.name} title={t("Brought back each run")} />
        </>
      )}
    </Box>
  );
}

/** What each step does, with "ask me first" switches and skip / bring back. */
export default function StepsCard({ skill, onChanged }: { skill: Skill; onChanged: (s: Skill) => void }) {
  const say = useNotify();
  const [busy, setBusy] = useState(false);

  async function change(body: Parameters<typeof api.changeSkill>[1], ok: string) {
    setBusy(true);
    try {
      onChanged(await api.changeSkill(skill.name, body));
      say(ok);
    } catch (err) {
      say(messageOf(err), true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Paper variant="outlined" sx={{ p: 2 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1 }}>
        <Typography variant="h6">{t("Steps")}</Typography>
        <Typography variant="caption" color="text.secondary">
          {t("Ask me first")}
        </Typography>
      </Stack>
      <Box component="ol" sx={{ m: 0, pl: 3 }}>
        {skill.steps.map((st, i) => {
          const n = i + 1;
          const asking = st.needsApproval && !st.skip;
          return (
            <Box
              component="li"
              key={n}
              sx={{
                py: 1,
                borderBottom: 1,
                borderColor: "divider",
                opacity: st.skip ? 0.55 : 1,
                "&::marker": { color: asking ? "warning.main" : "text.secondary" },
              }}
            >
              <Stack direction="row" spacing={1} sx={{ alignItems: "flex-start" }}>
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography variant="body2" component="div" sx={{ textDecoration: st.skip ? "line-through" : undefined }}>
                    {st.skip && <b>{t("Skipped:")} </b>}
                    {asking && (
                      <Box component="b" sx={{ color: "warning.main" }}>
                        {st.secret ? t("You type this yourself: ") : t("Asks you first: ")}
                      </Box>
                    )}
                    <StepText st={st} />
                  </Typography>
                  {st.approvalReason && (
                    <Typography variant="caption" color="text.secondary" component="div">
                      {st.approvalReason}
                    </Typography>
                  )}
                  {st.risky && (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      component="div"
                      sx={{ display: "flex", alignItems: "center", gap: 0.5 }}
                    >
                      <LockOutlined sx={{ fontSize: 14 }} />
                      {st.secret ? t("Only you type this.") : t("Sending, paying, deleting or publishing always asks.")}
                    </Typography>
                  )}
                  {st.skip && st.skipReason && (
                    <Typography variant="caption" color="text.secondary" component="div">
                      {st.skipReason}
                    </Typography>
                  )}
                  {!st.risky && (
                    <Button
                      size="small"
                      disabled={busy}
                      sx={{ px: 0, minWidth: 0 }}
                      onClick={() =>
                        change(
                          { skips: { [n]: !st.skip } },
                          t(st.skip ? "Step {n} is back." : "Step {n} will be skipped.", { n }),
                        )
                      }
                    >
                      {st.skip ? t("Bring it back") : t("Skip this step")}
                    </Button>
                  )}
                </Box>
                {!st.skip && st.action !== "goto" && (
                  <Switch
                    size="small"
                    checked={!!st.needsApproval}
                    disabled={busy || !!st.risky}
                    onChange={(e) =>
                      change(
                        { approvals: { [n]: e.target.checked } },
                        t(e.target.checked ? "Step {n} will ask you first." : "Step {n} won't ask any more.", { n }),
                      )
                    }
                    slotProps={{ input: { "aria-label": t("Ask me before step {n}: {what}", { n, what: st.description }) } }}
                  />
                )}
              </Stack>
            </Box>
          );
        })}
      </Box>
      {(skill.warnings ?? []).map((w) => (
        <Typography key={w} variant="body2" color="warning.main" sx={{ mt: 1 }}>
          {w}
        </Typography>
      ))}
      {Object.keys(skill.variables).length > 0 && (
        <Stack direction="row" sx={{ flexWrap: "wrap", gap: 0.5, mt: 1.5 }}>
          {Object.entries(skill.variables).map(([k, v]) => (
            <Tooltip key={k} title={t("last used: {v}", { v: v.default ?? "" })}>
              <Chip size="small" color="secondary" variant="outlined" label={`${k} · ${v.label || k}`} />
            </Tooltip>
          ))}
        </Stack>
      )}
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
        {t("Only on {sites}. Walaa refuses to act anywhere else.", {
          sites: (skill.allowedHosts ?? []).join(", ") || t("any site"),
        })}
      </Typography>
    </Paper>
  );
}
