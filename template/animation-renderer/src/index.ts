import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { config } from "./config.js";
import {
  claimNextRender,
  completeRender,
  failRender,
  heartbeat,
  pool,
} from "./database.js";
import { publicRenderError } from "./errors.js";
import { startHealthServer, type WorkerMetrics } from "./health.js";
import { launchRendererBrowser, renderAnimation } from "./render.js";
import { uploadRenderFiles } from "./storage.js";
import type { ClaimedRender } from "./types.js";

const instanceId = `${process.env.HOSTNAME ?? "local"}-${randomUUID()}`;
let stopping = false;
const metrics: WorkerMetrics = {
  startedAt: Date.now(),
  lastPollAt: Date.now(),
  active: 0,
  completed: 0,
  failed: 0,
};
const healthServer = startHealthServer(config.port, metrics);
const browser = await launchRendererBrowser();

async function processRender(render: ClaimedRender, workerId: string) {
  metrics.active += 1;
  let cleanup: (() => Promise<void>) | undefined;
  let progress = 1;
  const leaseHeartbeat = setInterval(
    () => {
      void heartbeat(render.id, workerId, progress).catch((error) =>
        console.error(
          JSON.stringify({
            event: "lease_heartbeat_failed",
            renderId: render.id,
            workerId,
            detail: error instanceof Error ? error.message : String(error),
          }),
        ),
      );
    },
    Math.max(5000, Math.floor(config.leaseMs / 3)),
  );
  try {
    console.log(
      JSON.stringify({
        event: "render_started",
        renderId: render.id,
        workerId,
      }),
    );
    const output = await renderAnimation({
      browser,
      render,
      onProgress: async (nextProgress) => {
        progress = nextProgress;
        await heartbeat(render.id, workerId, nextProgress);
      },
    });
    cleanup = output.cleanup;
    const keys = await uploadRenderFiles(render, output.files);
    await completeRender({ renderId: render.id, workerId, ...keys });
    metrics.completed += 1;
    console.log(
      JSON.stringify({
        event: "render_completed",
        renderId: render.id,
        workerId,
      }),
    );
  } catch (error) {
    metrics.failed += 1;
    const mapped = publicRenderError(error);
    console.error(
      JSON.stringify({
        event: "render_failed",
        renderId: render.id,
        workerId,
        code: mapped.code,
        detail: error instanceof Error ? error.message : String(error),
      }),
    );
    await failRender({ render, workerId, ...mapped });
  } finally {
    clearInterval(leaseHeartbeat);
    metrics.active -= 1;
    await cleanup?.();
  }
}

async function workerLoop(slot: number) {
  const workerId = `${instanceId}-${slot}`;
  while (!stopping) {
    metrics.lastPollAt = Date.now();
    try {
      const render = await claimNextRender(workerId);
      if (render) await processRender(render, workerId);
      else await delay(config.pollMs);
    } catch (error) {
      console.error(
        JSON.stringify({
          event: "worker_loop_error",
          workerId,
          detail: error instanceof Error ? error.message : String(error),
        }),
      );
      await delay(Math.min(10000, config.pollMs * 2));
    }
  }
}

async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  console.log(JSON.stringify({ event: "worker_stopping", signal, instanceId }));
  const deadline = Date.now() + 30000;
  while (metrics.active > 0 && Date.now() < deadline) await delay(250);
  healthServer.close();
  await browser.close();
  await pool.end();
}

process.once("SIGTERM", () => void shutdown("SIGTERM"));
process.once("SIGINT", () => void shutdown("SIGINT"));

console.log(
  JSON.stringify({
    event: "worker_started",
    instanceId,
    concurrency: config.concurrency,
    port: config.port,
  }),
);
await Promise.all(
  Array.from({ length: config.concurrency }, (_, index) => workerLoop(index)),
);
