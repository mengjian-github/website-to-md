"use client";

/**
 * The task tracker root a native tool wraps itself in: a plain element that
 * carries the capability, the operation and the tool's real state, so the
 * measurement kit's watcher (components/SiteEvents.tsx) can follow the
 * data-state transitions and report task_start / task_complete / task_error.
 * It renders nothing visible and holds no logic of its own.
 */
export function TrackTask({
  state,
  operation,
  capability,
  attempt = 1,
  retry = false,
  error,
}: {
  state: "idle" | "ready" | "working" | "complete" | "error";
  operation: string;
  /** The capability this run belongs to (url-to-markdown, …); defaults to the operation. */
  capability?: string;
  attempt?: number;
  retry?: boolean;
  error?: string;
}) {
  return (
    <div
      data-capability={capability ?? operation}
      data-operation={operation}
      data-state={state}
      data-attempt={attempt}
      data-retry={retry ? "true" : undefined}
      data-error={state === "error" && error ? error : undefined}
    />
  );
}
