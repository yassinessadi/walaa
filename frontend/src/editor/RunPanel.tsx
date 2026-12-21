import type { RunState } from "../api";

interface Props {
  run: RunState | null;
  onStop: () => void;
  onAnswer: (decision: "approve" | "skip" | "stop") => void;
  onShowStep: () => void;
}

const STATUS: Record<string, string> = {
  running: "Running…",
  done: "✓ Done",
  failed: "✗ Failed",
  stopped: "■ Stopped",
  expired: "Nobody answered",
};

/** What a run says while it runs: its messages, the question it waits on, and how it ended. */
export default function RunPanel({ run, onStop, onAnswer, onShowStep }: Props) {
  if (!run)
    return <p className="run-empty">Press ▶ Run: the step that is running lights up, and what the bloc says shows here.</p>;
  const running = run.status === "running";
  return (
    <div className="run">
      <div className="run-head">
        <span className={`run-status s-${run.status}`}>{STATUS[run.status] ?? run.status}</span>
        {running && (
          <button className="small" onClick={onShowStep}>
            Show the step
          </button>
        )}
        {running && (
          <button className="small danger" onClick={onStop}>
            ■ Stop
          </button>
        )}
      </div>
      {run.waiting && (
        <div className="waiting" dir="auto">
          <b>{run.waiting.question}?</b>
          <div className="row">
            <button className="primary" onClick={() => onAnswer("approve")}>
              Yes
            </button>
            <button onClick={() => onAnswer("skip")}>No</button>
            <button className="danger" onClick={() => onAnswer("stop")}>
              Stop the bloc
            </button>
          </div>
        </div>
      )}
      <ol className="run-lines" dir="auto">
        {run.lines.map((l, i) => (
          <li key={i}>{l}</li>
        ))}
      </ol>
      {run.error && (
        <p className="error" dir="auto">
          {run.error}
        </p>
      )}
      {run.result && (
        <p className="run-result" dir="auto">
          Result: {run.result}
        </p>
      )}
    </div>
  );
}
