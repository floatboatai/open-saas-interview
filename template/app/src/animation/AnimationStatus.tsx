import { CheckCircle2, Clock3, Loader2, TriangleAlert } from "lucide-react";
import { cn } from "../client/utils";

export function AnimationStatus({
  generationStatus,
  renderStatus,
}: {
  generationStatus: string;
  renderStatus?: string | null;
}) {
  const failed =
    generationStatus === "GENERATION_FAILED" || renderStatus === "FAILED";
  const succeeded = renderStatus === "SUCCEEDED";
  const active =
    generationStatus === "GENERATING" ||
    renderStatus === "QUEUED" ||
    renderStatus === "RENDERING";
  const label = failed
    ? "Failed"
    : succeeded
      ? "Ready"
      : renderStatus === "RENDERING"
        ? "Rendering"
        : renderStatus === "QUEUED"
          ? "Queued"
          : generationStatus === "PREVIEW_READY"
            ? "Preview ready"
            : "Generating";
  const Icon = failed
    ? TriangleAlert
    : succeeded
      ? CheckCircle2
      : active
        ? Loader2
        : Clock3;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        failed && "bg-destructive/10 text-destructive",
        succeeded && "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400",
        !failed && !succeeded && "bg-primary/10 text-primary",
      )}
    >
      <Icon className={cn("size-3.5", active && "animate-spin")} />
      {label}
    </span>
  );
}
