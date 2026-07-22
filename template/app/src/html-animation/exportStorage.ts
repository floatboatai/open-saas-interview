import { mkdir } from "node:fs/promises";
import path from "node:path";

/**
 * 视频导出本地存储根目录（相对进程 cwd）。
 * 成功成片与临时录制文件都落在此树下。
 */
export function getVideoExportRootDir(): string {
  return path.resolve(process.cwd(), "storage", "video-exports");
}

/**
 * 某条导出任务成片的最终路径。
 */
export function getExportJobOutputPath(
  userId: string,
  exportJobId: string,
  format: string,
): string {
  return path.join(
    getVideoExportRootDir(),
    userId,
    `${exportJobId}.${format}`,
  );
}

/**
 * 确保目录存在。
 */
export async function ensureDir(dirPath: string): Promise<void> {
  await mkdir(dirPath, { recursive: true });
}
