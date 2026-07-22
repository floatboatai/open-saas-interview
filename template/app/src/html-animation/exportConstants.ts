/** 导出格式：MP4 或 WebM */
export const EXPORT_FORMATS = ["mp4", "webm"] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** 允许的录制时长（秒） */
export const EXPORT_DURATIONS = [5, 10, 15] as const;
export type ExportDurationSeconds = (typeof EXPORT_DURATIONS)[number];

/** 允许的分辨率预设 */
export const EXPORT_RESOLUTIONS = [
  { width: 1280, height: 720, label: "720p" },
  { width: 1920, height: 1080, label: "1080p" },
] as const;

export type ExportResolution = (typeof EXPORT_RESOLUTIONS)[number];

/** 固定帧率 */
export const EXPORT_FPS = 30;

/** 默认录制参数 */
export const DEFAULT_EXPORT_DURATION: ExportDurationSeconds = 10;
export const DEFAULT_EXPORT_RESOLUTION: ExportResolution =
  EXPORT_RESOLUTIONS[0];
export const DEFAULT_EXPORT_FORMAT: ExportFormat = "mp4";

/** 任务状态四态 */
export const EXPORT_JOB_STATUSES = [
  "queued",
  "processing",
  "succeeded",
  "failed",
] as const;
export type ExportJobStatus = (typeof EXPORT_JOB_STATUSES)[number];

export function isActiveExportJobStatus(status: string): boolean {
  return status === "queued" || status === "processing";
}

export function resolutionKey(width: number, height: number): string {
  return `${width}x${height}`;
}

export function findExportResolution(
  width: number,
  height: number,
): ExportResolution | undefined {
  return EXPORT_RESOLUTIONS.find((r) => r.width === width && r.height === height);
}
