import { Handle, Position, type Node, type NodeProps } from "@xyflow/react";
import { memo, type CSSProperties } from "react";
import type { AgentFields, StartFields, ToolFields } from "../api";
import { HANDLE_LABEL, colorOf, handlesOf, labelOf } from "./steps";

export interface StepData extends Record<string, unknown> {
  kind: string;
  text?: string;
  note: string[];
  fields?: StartFields | ToolFields | AgentFields;
  error?: string;
  risky?: boolean;
  run?: "now" | "done"; // while a run is followed: the step running now, or one it went through
}

export type StepNodeType = Node<StepData, "step">;

/** What a node says on the canvas: short, the full line is in the panel on the right. */
function summary(d: StepData): string {
  if (d.kind === "start") {
    const f = d.fields as StartFields | undefined;
    const parts = [f?.name || "A new bloc"];
    if (f?.when) parts.push(`⏰ ${f.when}`);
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

const HANDLE_STYLE: Record<string, { position: Position; style: CSSProperties }> = {
  next: { position: Position.Bottom, style: { left: "50%" } },
  body: { position: Position.Right, style: { top: "50%" } },
  else: { position: Position.Bottom, style: { left: "18%" } },
  fails: { position: Position.Bottom, style: { left: "18%" } },
};

function StepNode({ data, selected }: NodeProps<StepNodeType>) {
  const color = colorOf(data.kind);
  const handles = handlesOf(data.kind);
  const isStart = data.kind === "start";
  return (
    <div
      className={`step${selected ? " selected" : ""}${data.error ? " has-error" : ""}${data.run ? ` run-${data.run}` : ""}`}
      style={{ borderColor: color }}
    >
      {!isStart && data.kind !== "define" && <Handle type="target" position={Position.Top} />}
      <div className="step-head" style={{ background: color }}>
        <span>{labelOf(data.kind)}</span>
        {data.risky && (
          <span className="badge" title="Asks you before it runs">
            asks you
          </span>
        )}
        {data.note.length > 0 && <span title={data.note.join("\n")}>💬</span>}
      </div>
      <div className="step-body" dir="auto">
        {summary(data)}
      </div>
      {data.error && <div className="step-error">{data.error}</div>}
      {handles.map((h) => (
        <Handle
          key={h}
          id={h}
          type="source"
          position={HANDLE_STYLE[h].position}
          style={HANDLE_STYLE[h].style}
          className={`h-${h}`}
        >
          {h !== "next" && <span className={`handle-label hl-${h}`}>{HANDLE_LABEL[h]}</span>}
        </Handle>
      ))}
    </div>
  );
}

export default memo(StepNode);
