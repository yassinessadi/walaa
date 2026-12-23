// One icon for each kind of step, on the canvas, in the step list and in the panel.
import AccountTreeOutlined from "@mui/icons-material/AccountTreeOutlined";
import AltRouteOutlined from "@mui/icons-material/AltRouteOutlined";
import ArticleOutlined from "@mui/icons-material/ArticleOutlined";
import AutoAwesomeOutlined from "@mui/icons-material/AutoAwesomeOutlined";
import BoltOutlined from "@mui/icons-material/BoltOutlined";
import BuildOutlined from "@mui/icons-material/BuildOutlined";
import CallSplitOutlined from "@mui/icons-material/CallSplitOutlined";
import ChatBubbleOutlineOutlined from "@mui/icons-material/ChatBubbleOutlineOutlined";
import CodeOutlined from "@mui/icons-material/CodeOutlined";
import DataObjectOutlined from "@mui/icons-material/DataObjectOutlined";
import DeleteSweepOutlined from "@mui/icons-material/DeleteSweepOutlined";
import ErrorOutlineOutlined from "@mui/icons-material/ErrorOutlineOutlined";
import ExtensionOutlined from "@mui/icons-material/ExtensionOutlined";
import FunctionsOutlined from "@mui/icons-material/FunctionsOutlined";
import HelpOutlineOutlined from "@mui/icons-material/HelpOutlineOutlined";
import FactCheckOutlined from "@mui/icons-material/FactCheckOutlined";
import HourglassEmptyOutlined from "@mui/icons-material/HourglassEmptyOutlined";
import InsertDriveFileOutlined from "@mui/icons-material/InsertDriveFileOutlined";
import KeyboardReturnOutlined from "@mui/icons-material/KeyboardReturnOutlined";
import LogoutOutlined from "@mui/icons-material/LogoutOutlined";
import LoopOutlined from "@mui/icons-material/LoopOutlined";
import OpenInNewOutlined from "@mui/icons-material/OpenInNewOutlined";
import PlaylistAddOutlined from "@mui/icons-material/PlaylistAddOutlined";
import RepeatOutlined from "@mui/icons-material/RepeatOutlined";
import ReplayOutlined from "@mui/icons-material/ReplayOutlined";
import ReportProblemOutlined from "@mui/icons-material/ReportProblemOutlined";
import RateReviewOutlined from "@mui/icons-material/RateReviewOutlined";
import RestoreOutlined from "@mui/icons-material/RestoreOutlined";
import SaveOutlined from "@mui/icons-material/SaveOutlined";
import ScheduleOutlined from "@mui/icons-material/ScheduleOutlined";
import SchoolOutlined from "@mui/icons-material/SchoolOutlined";
import SkipNextOutlined from "@mui/icons-material/SkipNextOutlined";
import SmartToyOutlined from "@mui/icons-material/SmartToyOutlined";
import StopCircleOutlined from "@mui/icons-material/StopCircleOutlined";
import SupportAgentOutlined from "@mui/icons-material/SupportAgentOutlined";
import SyncOutlined from "@mui/icons-material/SyncOutlined";
import TravelExploreOutlined from "@mui/icons-material/TravelExploreOutlined";
import WebOutlined from "@mui/icons-material/WebOutlined";
import type { SvgIconProps } from "@mui/material";
import type { ComponentType } from "react";

const ICONS: Record<string, ComponentType<SvgIconProps>> = {
  start: BoltOutlined,
  "tell me": ChatBubbleOutlineOutlined,
  "ask me": HelpOutlineOutlined,
  review: RateReviewOutlined,
  "ask ai": AutoAwesomeOutlined,
  agent: SmartToyOutlined,
  "ask agent": SupportAgentOutlined,
  find: TravelExploreOutlined,
  "read page": ArticleOutlined,
  open: OpenInNewOutlined,
  "run skill": SchoolOutlined,
  "use bloc": AccountTreeOutlined,
  "use tool": BuildOutlined,
  set: DataObjectOutlined,
  remember: SaveOutlined,
  recall: RestoreOutlined,
  add: PlaylistAddOutlined,
  if: CallSplitOutlined,
  "else if": AltRouteOutlined,
  else: AltRouteOutlined,
  "for each": LoopOutlined,
  repeat: RepeatOutlined,
  while: SyncOutlined,
  try: ReplayOutlined,
  "if it fails": ReportProblemOutlined,
  wait: HourglassEmptyOutlined,
  stop: StopCircleOutlined,
  expect: FactCheckOutlined,
  return: KeyboardReturnOutlined,
  fail: ReportProblemOutlined,
  import: ExtensionOutlined,
  define: FunctionsOutlined,
  "make page": WebOutlined,
  "make extension": ExtensionOutlined,
  "make file": InsertDriveFileOutlined,
  "make bloc": AccountTreeOutlined,
  "schedule skill": ScheduleOutlined,
  teach: SchoolOutlined,
  forget: DeleteSweepOutlined,
  remove: DeleteSweepOutlined,
  "leave loop": LogoutOutlined,
  next: SkipNextOutlined,
  line: ErrorOutlineOutlined,
};

/** The icon of a kind of step (a code icon for the rare ones). */
export function StepIcon({ kind, ...props }: { kind: string } & SvgIconProps) {
  const Icon = ICONS[kind] ?? CodeOutlined;
  return <Icon {...props} />;
}
