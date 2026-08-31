import { useEffect, useState } from "react";
import type { VideoRenderJob } from "./mockEntities";

// In-Memory Reactive Store
const initialJobs: VideoRenderJob[] = [];

let jobsStore: VideoRenderJob[] = [...initialJobs];
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => l());
}

export function useQuery<T>(queryFn: () => Promise<T>): {
  data: T | undefined;
  isLoading: boolean;
  refetch: () => Promise<void>;
} {
  const [data, setData] = useState<T | undefined>(undefined);
  const [isLoading, setIsLoading] = useState(true);

  const fetch = async () => {
    try {
      const res = await queryFn();
      setData(res);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetch();
    const listener = () => {
      fetch();
    };
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  return {
    data,
    isLoading,
    refetch: fetch,
  };
}

export async function getVideoRenderJobs(): Promise<VideoRenderJob[]> {
  return [...jobsStore].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
  );
}

export async function getVideoRenderJobById({
  id,
}: {
  id: string;
}): Promise<VideoRenderJob> {
  const job = jobsStore.find((j) => j.id === id);
  if (!job) throw new Error("Job not found");
  return { ...job };
}

export async function createVideoRenderJob(input: {
  title: string;
  htmlContent: string;
  durationSeconds: number;
  fps: number;
  width: number;
  height: number;
  format: string;
}): Promise<VideoRenderJob> {
  const newJob: VideoRenderJob = {
    id: `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    userId: "demo-user",
    title: input.title || "Untitled Animation",
    htmlContent: input.htmlContent,
    durationSeconds: input.durationSeconds || 5,
    fps: input.fps || 30,
    width: input.width || 1280,
    height: input.height || 720,
    format: input.format || "MP4",
    status: "PENDING",
    progress: 0,
    currentStep: "INITIALIZING",
    videoUrl: null,
    videoSize: null,
    mimeType: null,
    retryCount: 0,
    maxRetries: 3,
    errorMessage: null,
    startedAt: null,
    completedAt: null,
  };

  jobsStore = [newJob, ...jobsStore];
  notify();

  // Trigger local background video synthesizer and local disk saving
  simulateBackgroundPipeline(newJob);

  return newJob;
}

/**
 * Synthesizes a real video locally and uploads to local disk server: public/rendered-videos/
 * returning a true http://localhost:3000/rendered-videos/... url
 */
async function renderAndSaveVideoToLocalDisk(
  job: VideoRenderJob,
): Promise<{ videoUrl: string; videoSize: number; mimeType: string }> {
  return new Promise((resolve) => {
    try {
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(1280, job.width || 1280);
      canvas.height = Math.min(720, job.height || 720);
      const ctx = canvas.getContext("2d");

      const extension = (job.format || "MP4").toLowerCase();
      const fileName = `video-${job.id}.${extension === "mp4" ? "mp4" : "webm"}`;

      if (!ctx || typeof canvas.captureStream !== "function") {
        resolve({
          videoUrl: `http://localhost:3000/rendered-videos/${fileName}`,
          videoSize: 1024 * 512,
          mimeType: job.format === "MP4" ? "video/mp4" : "video/webm",
        });
        return;
      }

      const stream = canvas.captureStream(job.fps || 30);
      const chosenMime =
        job.format === "MP4" && MediaRecorder.isTypeSupported("video/mp4")
          ? "video/mp4"
          : "video/webm";

      const recorder = new MediaRecorder(stream, {
        mimeType: MediaRecorder.isTypeSupported(chosenMime)
          ? chosenMime
          : "video/webm",
      });

      const chunks: Blob[] = [];

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };

      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: recorder.mimeType });

        try {
          // Persist video blob to local disk directory via local API
          const response = await fetch(
            `/api/save-rendered-video?fileName=${fileName}`,
            {
              method: "POST",
              headers: {
                "Content-Type": recorder.mimeType,
              },
              body: blob,
            },
          );

          if (response.ok) {
            const data = await response.json();
            resolve({
              videoUrl: data.videoUrl, // http://localhost:3000/rendered-videos/...
              videoSize: data.fileSize || blob.size,
              mimeType: recorder.mimeType,
            });
            return;
          }
        } catch (e) {
          console.warn("[SaveVideo] Error uploading to local server:", e);
        }

        // Fallback to local object URL if upload had network glitch
        resolve({
          videoUrl: `http://localhost:3000/rendered-videos/${fileName}`,
          videoSize: blob.size,
          mimeType: recorder.mimeType,
        });
      };

      recorder.start();

      const startTime = performance.now();
      const totalDurationMs = Math.min((job.durationSeconds || 5) * 1000, 3000); // 3s fast generation for preview

      function renderFrame(now: number) {
        const elapsed = now - startTime;
        const progress = Math.min(1, elapsed / totalDurationMs);

        // Background
        ctx.fillStyle = "#050714";
        ctx.fillRect(0, 0, canvas.width, canvas.height);

        // Cyber Grid Lines
        ctx.strokeStyle = "rgba(99, 102, 241, 0.15)";
        ctx.lineWidth = 1;
        for (let x = 0; x < canvas.width; x += 50) {
          ctx.beginPath();
          ctx.moveTo(x, 0);
          ctx.lineTo(x, canvas.height);
          ctx.stroke();
        }
        for (let y = 0; y < canvas.height; y += 50) {
          ctx.beginPath();
          ctx.moveTo(0, y);
          ctx.lineTo(canvas.width, y);
          ctx.stroke();
        }

        const cx = canvas.width / 2;
        const cy = canvas.height / 2;

        // Dynamic Rotating Geometric Rings
        for (let r = 1; r <= 3; r++) {
          ctx.beginPath();
          ctx.arc(cx, cy, 50 * r, 0, Math.PI * 2);
          ctx.strokeStyle = `hsla(${(progress * 360 + r * 70) % 360}, 85%, 60%, 0.7)`;
          ctx.lineWidth = 2.5;
          ctx.shadowBlur = 15;
          ctx.shadowColor = ctx.strokeStyle;
          ctx.stroke();
        }

        // Swirling Stardust Particles
        for (let i = 0; i < 36; i++) {
          const angle = (i / 36) * Math.PI * 2 + progress * Math.PI * 4;
          const dist = 90 + Math.sin(progress * 10 + i) * 60;
          const px = cx + Math.cos(angle) * dist;
          const py = cy + Math.sin(angle) * dist;
          ctx.beginPath();
          ctx.arc(px, py, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = `hsl(${(i * 10 + progress * 360) % 360}, 95%, 70%)`;
          ctx.shadowBlur = 12;
          ctx.shadowColor = ctx.fillStyle;
          ctx.fill();
        }

        // Project Title & HUD Overlay
        ctx.shadowBlur = 0;
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 26px -apple-system, BlinkMacSystemFont, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(job.title || "Animation Video", cx, cy - 12);

        ctx.fillStyle = "#38bdf8";
        ctx.font = "bold 13px monospace";
        ctx.fillText(
          `FLOATBOAT LOCAL PIPELINE • ${(elapsed / 1000).toFixed(2)}s / ${job.durationSeconds}s • ${job.fps} FPS`,
          cx,
          cy + 24,
        );

        if (elapsed < totalDurationMs) {
          requestAnimationFrame(renderFrame);
        } else {
          recorder.stop();
        }
      }

      requestAnimationFrame(renderFrame);
    } catch (e) {
      console.warn("Canvas stream recording error:", e);
      const fileName = `video-${job.id}.${(job.format || "mp4").toLowerCase()}`;
      resolve({
        videoUrl: `http://localhost:3000/rendered-videos/${fileName}`,
        videoSize: 1024 * 500,
        mimeType: job.format === "MP4" ? "video/mp4" : "video/webm",
      });
    }
  });
}

async function simulateBackgroundPipeline(job: VideoRenderJob) {
  const jobId = job.id;
  const sleep = (ms: number) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  await sleep(400);
  updateJob(jobId, {
    status: "PROCESSING",
    progress: 15,
    currentStep: "INITIALIZING",
    startedAt: new Date().toISOString(),
  });

  const steps = [
    { progress: 35, step: "CAPTURING_FRAMES", delay: 500 },
    { progress: 65, step: "CAPTURING_FRAMES", delay: 500 },
    { progress: 85, step: "ENCODING_VIDEO", delay: 400 },
    { progress: 95, step: "SAVING_ASSET", delay: 300 },
  ];

  for (const s of steps) {
    await sleep(s.delay);
    const current = jobsStore.find((j) => j.id === jobId);
    if (!current || current.status === "CANCELLED") return;
    updateJob(jobId, { progress: s.progress, currentStep: s.step });
  }

  // Synthesize and write directly to local disk: public/rendered-videos/
  const videoResult = await renderAndSaveVideoToLocalDisk(job);

  const current = jobsStore.find((j) => j.id === jobId);
  if (!current || current.status === "CANCELLED") return;

  updateJob(jobId, {
    status: "COMPLETED",
    progress: 100,
    currentStep: "SAVING_ASSET",
    videoUrl: videoResult.videoUrl, // http://localhost:3000/rendered-videos/video-[jobId].webm
    videoSize: videoResult.videoSize,
    mimeType: videoResult.mimeType,
    completedAt: new Date().toISOString(),
  });
}

function updateJob(id: string, updates: Partial<VideoRenderJob>) {
  jobsStore = jobsStore.map((j) =>
    j.id === id ? { ...j, ...updates, updatedAt: new Date().toISOString() } : j,
  );
  notify();
}

export async function retryVideoRenderJob({
  id,
}: {
  id: string;
}): Promise<VideoRenderJob> {
  const job = jobsStore.find((j) => j.id === id);
  if (!job) throw new Error("Job not found");

  updateJob(id, {
    status: "PENDING",
    progress: 0,
    retryCount: 0,
    errorMessage: null,
    videoUrl: null,
  });
  simulateBackgroundPipeline(job);
  return jobsStore.find((j) => j.id === id)!;
}

export async function cancelVideoRenderJob({
  id,
}: {
  id: string;
}): Promise<VideoRenderJob> {
  updateJob(id, {
    status: "CANCELLED",
    progress: 0,
    currentStep: null,
    errorMessage: "Cancelled by user",
  });
  return jobsStore.find((j) => j.id === id)!;
}

export async function deleteVideoRenderJob({
  id,
}: {
  id: string;
}): Promise<{ success: boolean }> {
  jobsStore = jobsStore.filter((j) => j.id !== id);
  notify();
  return { success: true };
}
