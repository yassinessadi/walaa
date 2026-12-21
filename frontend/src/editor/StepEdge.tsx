import AddRounded from "@mui/icons-material/AddRounded";
import DeleteOutlineOutlined from "@mui/icons-material/DeleteOutlineOutlined";
import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { useState } from "react";
import { useActions } from "./actions";

/** An arrow between two steps. Point at it to put a step in between or take it away. */
export default function StepEdge(props: EdgeProps) {
  const { id, source, target, sourceHandleId, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition } = props;
  const actions = useActions();
  const [hover, setHover] = useState(false);
  const [path, x, y] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 14,
    offset: 24,
  });
  const handle = sourceHandleId || "next";
  const show = hover || props.selected;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={props.markerEnd} style={props.style} interactionWidth={24} />
      {/* a wide, invisible path that notices the mouse */}
      <path
        d={path}
        fill="none"
        stroke="transparent"
        strokeWidth={28}
        onMouseEnter={() => setHover(true)}
        onMouseLeave={() => setHover(false)}
      />
      <EdgeLabelRenderer>
        <div
          className={`edge-tools nodrag nopan${show ? " on" : ""}`}
          style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)` }}
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          <button title="Put a step here" onClick={(e) => actions?.quickAdd(source, handle, e.currentTarget, target)}>
            <AddRounded fontSize="inherit" />
          </button>
          <button title="Remove this arrow" className="danger" onClick={() => actions?.removeEdge(id)}>
            <DeleteOutlineOutlined fontSize="inherit" />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
}
