import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FakeVideoRenderer } from "./video-renderer";
import { LocalVideoObjectStore } from "./video-storage";

const temporaryDirectories: string[] = [];
const artifact = {
  title: "Video test",
  html: "<main>Safe</main>",
  css: "main{color:blue}",
  javascript: "",
  explanation: "A deterministic video fixture.",
  warnings: [],
};

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("video renderer and object store boundaries", () => {
  it("reports monotonic real phases and creates both fake outputs", async () => {
    const progress: Array<{ phase: string; value: number }> = [];
    const rendered = await new FakeVideoRenderer().render({
      artifact,
      durationSeconds: 3,
      resolution: "HD_720",
      signal: new AbortController().signal,
      onProgress: async (phase, value) => {
        progress.push({ phase, value });
      },
    });
    temporaryDirectories.push(join(rendered.webmPath, ".."));
    expect(progress.map((entry) => entry.value)).toEqual([5, 55, 70, 80]);
    expect(progress.map((entry) => entry.phase)).toEqual([
      "CAPTURING",
      "CAPTURING",
      "TRANSCODING",
      "TRANSCODING",
    ]);
    expect(rendered.actualDurationSeconds).toBe(3);
  });

  it("stops fake rendering before output when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      new FakeVideoRenderer().render({
        artifact,
        durationSeconds: 3,
        resolution: "HD_720",
        signal: controller.signal,
        onProgress: async () => undefined,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });

  it("publishes and deletes a private local object", async () => {
    const root = await mkdtemp(join(tmpdir(), "video-store-test-"));
    const sourceDirectory = await mkdtemp(join(tmpdir(), "video-source-test-"));
    temporaryDirectories.push(root, sourceDirectory);
    const source = join(sourceDirectory, "source.webm");
    await writeFile(source, "video-bytes");
    const store = new LocalVideoObjectStore(root);
    const published = await store.publish(
      source,
      "users/user/jobs/job/animation.webm",
      "video/webm",
    );
    expect(published.sizeBytes).toBe(11);
    await expect(store.getDownloadTarget(published.key)).resolves.toMatchObject(
      {
        kind: "local",
      },
    );
    await store.delete(published.key);
    await expect(store.getDownloadTarget(published.key)).rejects.toBeDefined();
  });

  it("rejects local storage path traversal", async () => {
    const root = await mkdtemp(join(tmpdir(), "video-store-test-"));
    temporaryDirectories.push(root);
    const store = new LocalVideoObjectStore(root);
    await expect(store.getDownloadTarget("../secret.mp4")).rejects.toThrow(
      "Invalid video storage key",
    );
  });
});
