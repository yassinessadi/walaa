import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";

/** A faint, dashed line: where the work goes after a branch's last step ("then"), or back to its loop ("repeat"). Only drawn. */
export default function ThenEdge(props: EdgeProps) {
  const [path, x, y] = getSmoothStepPath({
    sourceX: props.sourceX,
    sourceY: props.sourceY,
    targetX: props.targetX,
    targetY: props.targetY,
    sourcePosition: props.sourcePosition,
    targetPosition: props.targetPosition,
    borderRadius: 14,
    offset: 30,
  });
  const repeat = props.data?.kind === "repeat";
  return (
    <>
      <BaseEdge id={props.id} path={path} markerEnd={props.markerEnd} className={`then-line${repeat ? " repeat" : ""}`} />
      <EdgeLabelRenderer>
        <div className="then-label" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}>
          {repeat ? "repeat" : "then"}
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
