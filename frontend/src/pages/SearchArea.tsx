import SearchRounded from "@mui/icons-material/SearchRounded";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import { Box, Tab, Tabs } from "@mui/material";
import { Outlet, useLocation, useNavigate } from "react-router";
import { t } from "../i18n";

/** Search in the menu: two tabs, the web search (/search) and Find for me (/find). Each keeps its
 * own address, so links from the extension and from old bookmarks still open the right one. */
export default function SearchArea() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const here = pathname.startsWith("/find") ? "/find" : "/search";
  return (
    <Box>
      <Tabs
        value={here}
        onChange={(_, v) => navigate(v)}
        aria-label={t("Search or find")}
        sx={{ mb: 2, minHeight: 40, borderBottom: 1, borderColor: "divider", "& .MuiTab-root": { minHeight: 40 } }}
      >
        <Tab value="/search" icon={<SearchRounded fontSize="small" />} iconPosition="start" label={t("Search the web")} />
        <Tab value="/find" icon={<TravelExploreOutlined fontSize="small" />} iconPosition="start" label={t("Find for me")} />
      </Tabs>
      <Outlet />
    </Box>
  );
}
