import { useEffect, useRef } from "react";

const ACTIVE_RUN_STATUSES = new Set([
  "QUEUED",
  "RUNNING",
  "VALIDATING",
  "REPAIRING",
]);

/** Reports whether a Run still requires short polling. */
export function isActiveAgentRunStatus(status: string | undefined): boolean {
  return status ? ACTIVE_RUN_STATUSES.has(status) : false;
}

/** Polls through a stable callback reference and stops immediately when disabled. */
export function useAgentPolling(
  enabled: boolean,
  poll: () => void | Promise<void>,
  intervalMs: number,
): void {
  const pollRef = useRef(poll);
  useEffect(() => {
    pollRef.current = poll;
  }, [poll]);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => {
      void pollRef.current();
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [enabled, intervalMs]);
}
