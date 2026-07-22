import { createReadStream, existsSync } from "node:fs";
import path from "node:path";
import { HttpError } from "wasp/server";
import type { DownloadExportJobVideo } from "wasp/server/api";
import { getVideoExportRootDir } from "./exportStorage";

/**
 * 鉴权下载成功的导出任务视频文件。
 */
export const downloadExportJobVideo: DownloadExportJobVideo = async (
  request,
  response,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401, "未登录");
  }

  const jobId = request.params.jobId;
  if (!jobId || typeof jobId !== "string") {
    throw new HttpError(400, "缺少导出任务 ID");
  }

  const job = await context.entities.ExportJob.findFirst({
    where: { id: jobId, userId: context.user.id },
  });

  if (!job) {
    throw new HttpError(404, "导出任务不存在或无权下载");
  }

  if (job.status !== "succeeded" || !job.filePath) {
    throw new HttpError(409, "导出尚未成功，无法下载");
  }

  const resolvedPath = path.resolve(job.filePath);
  const exportRoot = getVideoExportRootDir();
  // 仅允许下载导出根目录下的文件，防止路径穿越
  if (
    resolvedPath !== exportRoot &&
    !resolvedPath.startsWith(exportRoot + path.sep)
  ) {
    throw new HttpError(403, "非法文件路径");
  }

  if (!existsSync(resolvedPath)) {
    throw new HttpError(404, "视频文件不存在，可能已被清理");
  }

  const filename = path.basename(resolvedPath);
  const contentType =
    job.format === "webm" ? "video/webm" : "video/mp4";

  // 前端 :3000、API :3001；覆盖 Helmet 默认 same-origin，否则 ky.blob() 读不到响应
  response.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
  response.setHeader("Content-Type", contentType);
  response.setHeader(
    "Content-Disposition",
    `attachment; filename="${filename}"`,
  );

  // 等流结束再返回，避免 Express 提前结束请求
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(resolvedPath);
    stream.on("error", (err) => {
      console.error("downloadExportJobVideo stream error:", err);
      if (!response.headersSent) {
        response.status(500).end("读取文件失败");
      } else {
        response.destroy(err);
      }
      reject(err);
    });
    response.on("finish", () => resolve());
    response.on("close", () => resolve());
    stream.pipe(response);
  });
};
