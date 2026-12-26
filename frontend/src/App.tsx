import { lazy } from "react";
import { Navigate, Route, Routes, useParams } from "react-router";
const Home = lazy(() => import("./pages/Home"));
const Lists = lazy(() => import("./pages/Lists"));
import { AuthGate } from "./auth";
import Shell from "./Shell";

// Each page loads when you first open it, so the app starts fast (the editor's React Flow is the biggest).
const Account = lazy(() => import("./pages/Account"));
const People = lazy(() => import("./pages/People"));
const Servers = lazy(() => import("./pages/Servers"));
const Agents = lazy(() => import("./pages/Agents"));
const Automations = lazy(() => import("./pages/Automations"));
const EditorPage = lazy(() => import("./editor/EditorPage"));
const Find = lazy(() => import("./pages/Find"));
const SearchArea = lazy(() => import("./pages/SearchArea"));
const Search = lazy(() => import("./pages/Search"));
const History = lazy(() => import("./pages/History"));
const Settings = lazy(() => import("./pages/Settings"));
const Setup = lazy(() => import("./pages/Setup"));
const Skill = lazy(() => import("./pages/Skill"));
const Skills = lazy(() => import("./pages/Skills"));
const Teach = lazy(() => import("./pages/Teach"));
const TeachDesktop = lazy(() => import("./pages/TeachDesktop"));
const TryPage = lazy(() => import("./pages/teach/TryPage"));
const RelaxPage = lazy(() => import("./pages/teach/RelaxPage"));
const Tools = lazy(() => import("./pages/Tools"));
const Waiting = lazy(() => import("./pages/Waiting"));

/** Every page of the app. */
export default function App() {
  return (
    <AuthGate>
      <Routes>
        <Route element={<Shell />}>
          <Route index element={<Home />} />
          <Route path="waiting" element={<Waiting />} />
          <Route path="lists" element={<Lists />} />
          <Route path="lists/:name" element={<Lists />} />
          <Route path="notes/:note" element={<Lists />} />
          <Route path="editor" element={<EditorPage />} />
          <Route path="skills" element={<Skills />} />
          <Route path="skills/:name" element={<Skill />} />
          <Route path="teach" element={<Teach />} />
          <Route path="teach/desktop" element={<TeachDesktop />} />
          <Route path="teach/:skill/try" element={<TryPage />} />
          <Route path="teach/:skill/relax" element={<RelaxPage />} />
          <Route path="sites" element={<Navigate to="/tools/sites" replace />} />
          <Route element={<SearchArea />}>
            <Route path="search" element={<Search />} />
            <Route path="find" element={<Find />} />
            <Route path="find/:id" element={<Find />} />
          </Route>
          <Route path="inspect" element={<Navigate to="/history/steps" replace />} />
          <Route path="inspect/:run" element={<ToSteps />} />
          <Route path="history" element={<History />} />
          <Route path="history/steps" element={<History />} />
          <Route path="history/steps/:run" element={<History />} />
          <Route path="history/:skill" element={<History />} />
          <Route path="agents" element={<Agents />} />
          <Route path="agents/:name" element={<Agents />} />
          <Route path="automations" element={<Automations />} />
          <Route path="tools" element={<Tools />} />
          <Route path="tools/:view" element={<Tools />} />
          <Route path="tools/:view/:name" element={<Tools />} />
          <Route path="settings" element={<Settings />} />
          <Route path="setup" element={<Setup />} />
          <Route path="account" element={<Account />} />
          <Route path="people" element={<People />} />
          <Route path="servers" element={<Servers />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AuthGate>
  );
}

/** Old /inspect/<run> links: Inspect is now History → Step by step. */
function ToSteps() {
  const { run = "" } = useParams();
  return <Navigate to={`/history/steps/${encodeURIComponent(run)}`} replace />;
}
