import { mkdir, unlink } from "node:fs/promises";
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

/**
 * 尽力删除导出视频文件；文件不存在时忽略。
 * 仅删除位于导出根目录下的路径，防止误删。
 */
export async function deleteExportVideoFile(
  filePath: string | null | undefined,
): Promise<void> {
  if (!filePath) {
    return;
  }

  const resolvedPath = path.resolve(filePath);
  const exportRoot = getVideoExportRootDir();
  if (
    resolvedPath !== exportRoot &&
    !resolvedPath.startsWith(exportRoot + path.sep)
  ) {
    console.warn(
      "deleteExportVideoFile: refuse to delete outside export root:",
      resolvedPath,
    );
    return;
  }

  try {
    await unlink(resolvedPath);
  } catch {
    // 文件可能尚未写出或已被清理
  }
}
