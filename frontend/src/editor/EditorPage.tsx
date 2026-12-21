import { ReactFlowProvider } from "@xyflow/react";
import "@xyflow/react/dist/style.css";
import Editor from "./Editor";
import "./styles.css";

/** The editor page, loaded on its own so the rest of the app opens fast. */
export default function EditorPage() {
  return (
    <ReactFlowProvider>
      <Editor />
    </ReactFlowProvider>
  );
}
