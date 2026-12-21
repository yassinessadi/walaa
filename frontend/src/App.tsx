import { Box, CircularProgress } from "@mui/material";
import { Suspense, lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import Classic from "./pages/Classic";
import Home from "./pages/Home";
import Waiting from "./pages/Waiting";
import Shell from "./Shell";

// The editor (React Flow) is the heaviest page: it loads only when you open it.
const EditorPage = lazy(() => import("./editor/EditorPage"));

/** Every page of the app. Pages not moved yet open the classic dashboard. */
export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="waiting" element={<Waiting />} />
        <Route
          path="editor"
          element={
            <Suspense
              fallback={
                <Box sx={{ display: "grid", placeItems: "center", height: "100%" }}>
                  <CircularProgress />
                </Box>
              }
            >
              <EditorPage />
            </Suspense>
          }
        />
        <Route path="skills" element={<Classic view="skills" title="Skills" />} />
        <Route path="find" element={<Classic view="find" title="Find for me" />} />
        <Route path="history" element={<Classic view="history" title="History" />} />
        <Route path="settings" element={<Classic view="settings" title="Settings" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
