import { type SeoCheck, type SeoReport } from "./seoChecker";

const SEVERITY_STYLES: Record<
  SeoCheck["severity"],
  { dot: string; label: string }
> = {
  error: { dot: "bg-red-500", label: "text-red-600 dark:text-red-400" },
  warning: { dot: "bg-yellow-500", label: "text-yellow-600 dark:text-yellow-400" },
  ok: { dot: "bg-green-500", label: "text-green-600 dark:text-green-400" },
};

function scoreColor(score: number): string {
  if (score >= 80) return "text-green-600 dark:text-green-400";
  if (score >= 50) return "text-yellow-600 dark:text-yellow-400";
  return "text-red-600 dark:text-red-400";
}

/**
 * Renders an SEO report. Pure presentational component — the report is computed
 * by the shared `analyzeSeo` rule engine (client-side live, or server-side).
 */
export function SeoReportPanel({ report }: { report: SeoReport }) {
  return (
    <div className="border-input rounded-md border p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-semibold">SEO check</h3>
        <div className="flex items-baseline gap-1">
          <span className={`text-2xl font-bold ${scoreColor(report.score)}`}>
            {report.score}
          </span>
          <span className="text-muted-foreground text-xs">/100</span>
        </div>
      </div>

      <div className="text-muted-foreground mb-3 flex gap-3 text-xs">
        <span>{report.summary.errors} errors</span>
        <span>{report.summary.warnings} warnings</span>
        <span>{report.summary.passed} passed</span>
      </div>

      <ul className="flex flex-col gap-2">
        {report.checks.map((check) => {
          const styles = SEVERITY_STYLES[check.severity];
          return (
            <li key={check.id} className="flex items-start gap-2 text-sm">
              <span
                className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${styles.dot}`}
                aria-hidden
              />
              <div>
                <span className={`font-medium ${styles.label}`}>
                  {check.label}:
                </span>{" "}
                <span>{check.message}</span>
                {check.suggestion && check.severity !== "ok" && (
                  <div className="text-muted-foreground text-xs">
                    → {check.suggestion}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
