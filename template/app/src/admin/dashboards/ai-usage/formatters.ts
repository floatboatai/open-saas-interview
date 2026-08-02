import type { AiCallStatus } from "../../../demo-ai-app/ai-usage/adminTypes";

export const STATUS_LABELS: Record<AiCallStatus, string> = {
  RESERVED: "Reserved",
  PROVIDER_STARTED: "Provider started",
  SUCCEEDED: "Succeeded",
  FAILED: "Failed",
  OUTCOME_UNKNOWN: "Outcome unknown",
};

export function formatUsdMicros(micros: number | null): string {
  if (micros === null) return "--";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  }).format(micros / 1_000_000);
}

export function formatNumber(value: number | null): string {
  if (value === null) return "--";
  return new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(
    value,
  );
}

export function formatPercent(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(value);
}

export function formatDuration(milliseconds: number | null): string {
  if (milliseconds === null) return "--";
  if (milliseconds < 1_000) return `${milliseconds} ms`;
  return `${(milliseconds / 1_000).toFixed(milliseconds < 10_000 ? 1 : 0)} s`;
}

export function formatDateTime(value: string | null): string {
  if (!value) return "--";
  return new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

export function shortId(value: string): string {
  return value.length <= 12 ? value : `${value.slice(0, 8)}...`;
}
