const activeRunControllers = new Map<string, AbortController>();

/** Registers the controller used for best-effort in-process cancellation. */
export function registerRunController(
  runId: string,
  controller: AbortController,
): void {
  activeRunControllers.set(runId, controller);
}

/** Removes a controller after a worker reaches a terminal or yielded state. */
export function unregisterRunController(runId: string): void {
  activeRunControllers.delete(runId);
}

/** Aborts a running provider call when the request reaches the same instance. */
export function requestLocalRunCancellation(runId: string): void {
  activeRunControllers.get(runId)?.abort();
}
