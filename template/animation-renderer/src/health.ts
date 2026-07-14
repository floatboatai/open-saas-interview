import { createServer } from "node:http";
import { checkDatabase } from "./database.js";

export type WorkerMetrics = {
  startedAt: number;
  lastPollAt: number;
  active: number;
  completed: number;
  failed: number;
};

export function startHealthServer(port: number, metrics: WorkerMetrics) {
  const server = createServer(async (request, response) => {
    if (request.url === "/metrics") {
      response.setHeader("content-type", "text/plain; version=0.0.4");
      response.end(
        [
          `animation_worker_active ${metrics.active}`,
          `animation_worker_completed_total ${metrics.completed}`,
          `animation_worker_failed_total ${metrics.failed}`,
          `animation_worker_last_poll_timestamp_ms ${metrics.lastPollAt}`,
        ].join("\n") + "\n",
      );
      return;
    }
    if (request.url !== "/health") {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    try {
      await checkDatabase();
      const pollHealthy = Date.now() - metrics.lastPollAt < 60000;
      response.statusCode = pollHealthy ? 200 : 503;
      response.setHeader("content-type", "application/json");
      response.end(
        JSON.stringify({
          status: pollHealthy ? "ok" : "stale",
          uptimeSeconds: Math.floor((Date.now() - metrics.startedAt) / 1000),
          active: metrics.active,
        }),
      );
    } catch {
      response.statusCode = 503;
      response.end(JSON.stringify({ status: "database-unavailable" }));
    }
  });
  server.listen(port, "0.0.0.0");
  return server;
}
