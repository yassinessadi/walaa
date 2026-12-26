import LockOutlined from "@mui/icons-material/LockOutlined";
import { Chip, Stack, Step, StepButton, StepLabel, Stepper } from "@mui/material";
import { Link as RouterLink } from "react-router";
import { t } from "../../i18n";

const STEPS = ["Tell", "Show", "Try", "Relax"] as const;

/** The 4 steps of teaching a task. Finished steps are links back; going back keeps your work
 *  (the plan, the recordings and the skill are all saved by the server). */
export default function TeachSteps({ active, skill, reached = active }: { active: number; skill?: string; reached?: number }) {
  const to = (i: number) => {
    if (i <= 1) return skill ? `/teach?skill=${encodeURIComponent(skill)}` : "/teach";
    if (i === 2 && skill) return `/teach/${encodeURIComponent(skill)}/try`;
    if (i === 3 && skill) return `/teach/${encodeURIComponent(skill)}/relax`;
    return null;
  };
  return (
    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1.5 }}>
      <Stepper
        activeStep={active}
        nonLinear
        sx={{ flex: 1, minWidth: 0, maxWidth: 560, "& .MuiStepLabel-label": { fontSize: { xs: 13, sm: 14 } } }}
        aria-label={t("Teaching steps")}
      >
        {STEPS.map((l, i) => {
          const link = i !== active && i <= reached ? to(i) : null;
          return (
            <Step key={l} completed={i < active || (i !== active && i <= reached)}>
              {link ? (
                <StepButton component={RouterLink} to={link} sx={{ minHeight: 44 }}>
                  {t(l)}
                </StepButton>
              ) : (
                <StepLabel aria-current={i === active ? "step" : undefined}>{t(l)}</StepLabel>
              )}
            </Step>
          );
        })}
      </Stepper>
      <Chip
        icon={<LockOutlined />}
        color="success"
        variant="outlined"
        label={t("Private · runs on this computer")}
        sx={{ display: { xs: "none", sm: "flex" } }}
      />
    </Stack>
  );
}
