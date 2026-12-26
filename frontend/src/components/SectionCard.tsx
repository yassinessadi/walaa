import { Paper, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";

/** A titled card on a page: its title, something on the right (a button, a chip), then what's in it. */
export default function SectionCard(props: { title: string; action?: ReactNode; spaced?: boolean; children: ReactNode }) {
  return (
    <Paper variant="outlined" sx={{ p: 2.5 }}>
      <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", mb: 1.5 }}>
        <Typography variant="h6">{props.title}</Typography>
        {props.action}
      </Stack>
      {props.spaced ? <Stack spacing={1.5}>{props.children}</Stack> : props.children}
    </Paper>
  );
}
