import { lazy } from "react";
import { Navigate, Route, Routes } from "react-router";
import Classic from "./pages/Classic";
import Home from "./pages/Home";
import Shell from "./Shell";

// Each page loads when you first open it, so the app starts fast (the editor's React Flow is the biggest).
const EditorPage = lazy(() => import("./editor/EditorPage"));
const Skill = lazy(() => import("./pages/Skill"));
const Skills = lazy(() => import("./pages/Skills"));
const Waiting = lazy(() => import("./pages/Waiting"));

/** Every page of the app. Pages not moved yet open the classic dashboard. */
export default function App() {
  return (
    <Routes>
      <Route element={<Shell />}>
        <Route index element={<Home />} />
        <Route path="waiting" element={<Waiting />} />
        <Route path="editor" element={<EditorPage />} />
        <Route path="skills" element={<Skills />} />
        <Route path="skills/:name" element={<Skill />} />
        <Route path="find" element={<Classic view="find" title="Find for me" />} />
        <Route path="history" element={<Classic view="history" title="History" />} />
        <Route path="settings" element={<Classic view="settings" title="Settings" />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
