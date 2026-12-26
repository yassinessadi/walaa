import CheckCircleRounded from "@mui/icons-material/CheckCircleRounded";
import ContentCopyOutlined from "@mui/icons-material/ContentCopyOutlined";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import ErrorRounded from "@mui/icons-material/ErrorRounded";
import ModeCommentOutlined from "@mui/icons-material/ModeCommentOutlined";
import AddRounded from "@mui/icons-material/AddRounded";
import { CircularProgress } from "@mui/material";
import { Handle, NodeToolbar, Position, type Node, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties } from "react";
import type { AgentFields, StartFields, ToolFields } from "../api";
import { useActions } from "./actions";
import { StepIcon } from "./icons";
import { HANDLE_LABEL, colorOf, handlesOf, labelOf } from "./steps";
import { drawnOf, logoColor, ToolGlyph } from "../pages/tools/parts";

export interface StepData extends Record<string, unknown> {
  kind: string;
  text?: string;
  note: string[]; // "" is a blank line above the step, kept so the text keeps its lines
  after?: string; // the comment at the end of its line
  before?: string; // a function: the step it is written above
  fields?: StartFields | ToolFields | AgentFields;
  error?: string;
  risky?: boolean;
  run?: "now" | "done"; // while a run is followed: the step running now, or one it went through
  free?: string[]; // the dots with no arrow out yet: they get a "+"
}

export type StepNodeType = Node<StepData, "step">;

/** What a node says on the canvas: short, the full line is in the panel on the right. */
export function summary(d: StepData): string {
  if (d.kind === "start") {
    const f = d.fields as StartFields | undefined;
    const parts = [f?.name || "A new bloc"];
    if (f?.when) parts.push(f.when);
    if (f?.inputs?.length) parts.push(`inputs: ${f.inputs.map((i) => i[0]).join(", ")}`);
    return parts.join(" · ");
  }
  if (d.kind === "use tool" && d.fields) {
    const f = d.fields as ToolFields;
    return `${f.tool}.${f.action}${f.into ? ` → ${f.into}` : ""}`;
  }
  if (d.kind === "agent" && d.fields) {
    const f = d.fields as AgentFields;
    return `${f.name || "agent"}: ${f.goal || "(no goal yet)"}`;
  }
  return d.text ?? "";
}

const HANDLE_AT: Record<string, { position: Position; style: CSSProperties }> = {
  next: { position: Position.Bottom, style: { left: "50%" } },
  body: { position: Position.Right, style: { top: "50%" } },
  else: { position: Position.Bottom, style: { left: "16%" } },
  fails: { position: Position.Bottom, style: { left: "16%" } },
};

function StepNode({ id, data, selected }: NodeProps<StepNodeType>) {
  const actions = useActions();
  const comments = [...data.note, data.after ?? ""].filter((c) => c.trim());
  const tool = data.kind === "use tool" ? ((data.fields as { tool?: string } | undefined)?.tool ?? "") : "";
  const logo = tool ? actions?.iconOf?.(tool) : null;
  const Drawn = tool && !logo ? drawnOf(tool) : undefined;
  const color = logoColor(logo) ?? colorOf(data.kind);
  const title = (tool && actions?.titleOf?.(tool)) || labelOf(data.kind);
  const handles = handlesOf(data.kind);
  const isStart = data.kind === "start";
  const free = new Set(data.free ?? []);
  const cls = ["step", isStart && "trigger", selected && "selected", data.error && "has-error", data.run && `run-${data.run}`]
    .filter(Boolean)
    .join(" ");
  return (
    <div className={cls} style={{ "--c": color } as CSSProperties}>
      {!isStart && (
        <NodeToolbar isVisible={selected} position={Position.Top} align="end" offset={8}>
          <div className="node-tools">
            <button title="Duplicate" onClick={() => actions?.duplicate(id)}>
              <ContentCopyOutlined fontSize="inherit" />
            </button>
            <button title="Delete (Del)" className="danger" onClick={() => actions?.remove(id)}>
              <DeleteOutlineOutlined fontSize="inherit" />
            </button>
          </div>
        </NodeToolbar>
      )}
      {!isStart && data.kind !== "define" && <Handle type="target" position={Position.Top} />}
      <div className="step-icon">
        {logo ? (
          <ToolGlyph icon={logo} size={20} />
        ) : Drawn ? (
          <Drawn sx={{ fontSize: 20 }} />
        ) : (
          <StepIcon kind={data.kind} fontSize="small" />
        )}
      </div>
      <div className="step-main">
        <div className="step-title">
          <span>{title}</span>
          {data.risky && (
            <span className="step-badge" title="Asks you before it runs">
              asks you
            </span>
          )}
        </div>
        <div className="step-sub" dir="auto">
          {summary(data) || <i>empty</i>}
        </div>
        {data.error && (
          <div className="step-error" dir="auto">
            {data.error}
          </div>
        )}
      </div>
      <div className="step-state">
        {data.run === "now" && <CircularProgress size={14} thickness={6} />}
        {data.run === "done" && <CheckCircleRounded className="ok" fontSize="small" titleAccess="Done" />}
        {data.error && <ErrorRounded className="bad" fontSize="small" titleAccess="Something to fix" />}
        {comments.length > 0 && <ModeCommentOutlined fontSize="small" titleAccess={comments.join("\n")} />}
      </div>
      {handles.map((h) => (
        <Handle key={h} id={h} type="source" position={HANDLE_AT[h].position} style={HANDLE_AT[h].style} className={`h-${h}`}>
          {h !== "next" && <span className={`handle-label hl-${h}`}>{HANDLE_LABEL[h]}</span>}
        </Handle>
      ))}
      {handles
        .filter((h) => free.has(h) && (h === "next" || h === "body" || selected))
        .map((h) => (
          <button
            key={`add-${h}`}
            className={`add-step nodrag nopan add-${h}`}
            title={`Add a step (${HANDLE_LABEL[h]})`}
            onClick={(e) => actions?.quickAdd(id, h, e.currentTarget)}
          >
            <AddRounded fontSize="inherit" />
          </button>
        ))}
    </div>
  );
}

export default memo(StepNode);
