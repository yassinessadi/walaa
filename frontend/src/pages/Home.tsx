import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import PendingActionsOutlined from "@mui/icons-material/PendingActionsOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import { Alert, Box, Card, CardActionArea, CardContent, Stack, Typography } from "@mui/material";
import type { ReactNode } from "react";
import { Link } from "react-router";
import { usePendingContext } from "../Shell";

interface Tile {
  to: string;
  title: string;
  text: string;
  icon: ReactNode;
}

const TILES: Tile[] = [
  {
    to: "/editor",
    title: "Build a bloc",
    text: "Drag steps, connect them, run and watch each step.",
    icon: <AccountTreeOutlined />,
  },
  { to: "/waiting", title: "Needs you", text: "Steps that wait for your yes before they act.", icon: <PendingActionsOutlined /> },
  { to: "/skills", title: "Skills", text: "What Walaa learned to do in your browser.", icon: <SchoolOutlined /> },
  { to: "/find", title: "Find for me", text: "Anime, dramas and films ranked by reviews.", icon: <TravelExploreOutlined /> },
];

export default function Home() {
  const { items } = usePendingContext();
  return (
    <Stack spacing={3} sx={{ maxWidth: 960 }}>
      <Box>
        <Typography variant="h4" gutterBottom>
          Welcome to Walaa
        </Typography>
        <Typography color="text.secondary">Your agent on this computer. Nothing risky happens without your yes.</Typography>
      </Box>
      {items.length > 0 && (
        <Alert severity="warning" action={<Link to="/waiting">Open</Link>}>
          {items.length === 1 ? "1 step is waiting for you." : `${items.length} steps are waiting for you.`}
        </Alert>
      )}
      <Box sx={{ display: "grid", gap: 2, gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))" }}>
        {TILES.map((t) => (
          <Card key={t.to} variant="outlined">
            <CardActionArea component={Link} to={t.to} sx={{ height: "100%" }}>
              <CardContent>
                <Box sx={{ color: "primary.main", mb: 1 }}>{t.icon}</Box>
                <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                  {t.title}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  {t.text}
                </Typography>
              </CardContent>
            </CardActionArea>
          </Card>
        ))}
      </Box>
    </Stack>
  );
}
