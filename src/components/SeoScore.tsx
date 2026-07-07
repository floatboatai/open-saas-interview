/**
 * SEO Score Badge — Visual indicator for blog post SEO health.
 *
 * Shows a color-coded score badge (0-100) with a tooltip
 * listing the top findings.
 *
 * Design: Compact enough for list pages, detailed enough for hover.
 * Gradients: red(0-50) → yellow(51-70) → green(71-90) → blue(91-100).
 */
import type { SeoAuditReport } from '../lib/seo-checker';

interface SeoScoreProps {
  /** Full audit report from /api/seo-check */
  report: SeoAuditReport;
  /** Show the full findings list inline (for detail pages) */
  showDetails?: boolean;
}

export default function SeoScore({ report, showDetails = false }: SeoScoreProps) {
  const { score, summary, findings } = report;

  // Color mapping based on score tiers
  const colorClass =
    score >= 91
      ? 'bg-blue-100 text-blue-800 border-blue-300'
      : score >= 71
        ? 'bg-green-100 text-green-800 border-green-300'
        : score >= 51
          ? 'bg-yellow-100 text-yellow-800 border-yellow-300'
          : 'bg-red-100 text-red-800 border-red-300';

  const scoreLabel =
    score >= 91 ? 'Excellent' : score >= 71 ? 'Good' : score >= 51 ? 'Needs Work' : 'Poor';

  return (
    <div className="seo-score-container">
      {/* Compact badge */}
      <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full border ${colorClass}`}>
        <span className="font-bold text-lg">{score}</span>
        <span className="text-xs opacity-75">{scoreLabel}</span>
        {summary.critical > 0 && (
          <span className="text-xs bg-red-200 text-red-800 px-1 rounded">{summary.critical} critical</span>
        )}
      </div>

      {/* Detail panel */}
      {showDetails && findings.length > 0 && (
        <div className="mt-3 space-y-2 text-sm">
          {findings.map((f, i) => (
            <div
              key={i}
              className={`p-3 rounded border-l-4 ${
                f.severity === 'critical'
                  ? 'border-red-500 bg-red-50'
                  : f.severity === 'warning'
                    ? 'border-yellow-500 bg-yellow-50'
                    : 'border-blue-500 bg-blue-50'
              }`}
            >
              <div className="flex items-start justify-between">
                <p className="font-medium text-gray-900">{f.issue}</p>
                <span className="text-xs text-gray-500 ml-2 whitespace-nowrap">-{f.penalty} pts</span>
              </div>
              <p className="text-gray-600 mt-1">💡 {f.suggestion}</p>
            </div>
          ))}
        </div>
      )}

      {/* Summary stats */}
      <div className="flex gap-3 mt-2 text-xs text-gray-500">
        <span>🔴 {summary.critical} critical</span>
        <span>🟡 {summary.warning} warnings</span>
        <span>🔵 {summary.info} info</span>
      </div>
    </div>
  );
}
