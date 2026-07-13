/** Calculates success rate from completed successful and failed Runs only. */
export function calculateRunSuccessRatePercent(statuses: string[]): number {
  const succeeded = statuses.filter((status) => status === "SUCCEEDED").length;
  const failed = statuses.filter((status) => status === "FAILED").length;
  const completed = succeeded + failed;
  return completed ? Math.round((succeeded / completed) * 100) : 0;
}

/** Calculates nearest-rank P95 from completed model invocation durations. */
export function calculateP95DurationMs(
  durations: Array<number | null>,
): number {
  const completed = durations
    .filter((duration): duration is number => duration !== null)
    .sort((a, b) => a - b);
  if (!completed.length) return 0;
  return completed[
    Math.min(completed.length - 1, Math.ceil(completed.length * 0.95) - 1)
  ];
}
