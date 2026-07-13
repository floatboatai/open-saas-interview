import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";

const runtimeMocks = vi.hoisted(() => ({
  verifyAnimationVideoDownloadToken: vi.fn(),
  getOwnedVideoAssetDownload: vi.fn(),
}));

vi.mock("./video-runtime", () => runtimeMocks);

import { downloadAnimationVideo } from "./video-download";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  vi.clearAllMocks();
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

/** Creates the writable subset of an Express response used by the download API. */
function createMockResponse() {
  const response = new PassThrough() as PassThrough & {
    type: ReturnType<typeof vi.fn>;
    setHeader: ReturnType<typeof vi.fn>;
    status: ReturnType<typeof vi.fn>;
    json: ReturnType<typeof vi.fn>;
    redirect: ReturnType<typeof vi.fn>;
  };
  response.type = vi.fn(() => response);
  response.setHeader = vi.fn();
  response.status = vi.fn(() => response);
  response.json = vi.fn(() => response);
  response.redirect = vi.fn(() => response);
  return response;
}

describe("video download API", () => {
  it("streams local video bytes with attachment headers", async () => {
    const directory = await mkdtemp(join(tmpdir(), "video-download-test-"));
    temporaryDirectories.push(directory);
    const path = join(directory, "animation.webm");
    await writeFile(path, "video-stream-bytes");
    runtimeMocks.verifyAnimationVideoDownloadToken.mockReturnValue("user-id");
    runtimeMocks.getOwnedVideoAssetDownload.mockResolvedValue({
      asset: { format: "WEBM", mimeType: "video/webm" },
      target: { kind: "local", path },
    });
    const response = createMockResponse();
    const chunks: Buffer[] = [];
    response.on("data", (chunk: Buffer) => chunks.push(chunk));

    await downloadAnimationVideo(
      {
        method: "GET",
        params: { assetId: "f944b074-4875-43ea-ab70-e5fbc34ed8ea" },
        query: { token: "signed-token" },
      } as never,
      response as never,
      {} as never,
    );

    expect(Buffer.concat(chunks).toString("utf8")).toBe("video-stream-bytes");
    expect(response.type).toHaveBeenCalledWith("video/webm");
    expect(response.setHeader).toHaveBeenCalledWith(
      "Content-Disposition",
      'attachment; filename="animation-f944b074-4875-43ea-ab70-e5fbc34ed8ea.webm"',
    );
  });
});
