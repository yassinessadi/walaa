import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import { Button, Paper, Stack, Typography } from "@mui/material";

/** A page that hasn't moved to the new app yet: it still lives in the classic dashboard. */
export default function Classic({ view, title }: { view: string; title: string }) {
  return (
    <Stack spacing={2} sx={{ maxWidth: 640 }}>
      <Typography variant="h5">{title}</Typography>
      <Paper variant="outlined" sx={{ p: 3 }}>
        <Stack spacing={2} sx={{ alignItems: "flex-start" }}>
          <Typography color="text.secondary">
            This page is still in the classic dashboard. It moves here soon; until then everything works there as before.
          </Typography>
          <Button variant="contained" href={`/classic#${view}`} endIcon={<OpenInNewOutlined />}>
            Open {title} in the classic dashboard
          </Button>
        </Stack>
      </Paper>
    </Stack>
  );
}
