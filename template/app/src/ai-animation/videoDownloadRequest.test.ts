import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, handleApiError } from "wasp/client/api";
import { downloadVideoExport } from "./videoDownloadRequest";
import { EXPORT_FORMAT_SPECS, EXPORT_FORMATS } from "./videoExportFormat";

/**
 * The client half of the download (C-34).
 *
 * The seam is `wasp/client/api` — Wasp's authenticated ky instance. That choice
 * is the point of the module: a plain `<a href>` or `window.open` pointing at
 * the endpoint is a browser navigation, carries no `Authorization` header and
 * would always come back 401. So the suite asserts *how* the bytes are
 * fetched (a GET through `api`, arriving as a Blob) and *how* they are handed
 * to the browser (an anchor pointing at an object URL for that Blob, never at
 * the endpoint), which is exactly what an `<a href>` implementation would fail.
 *
 * Mutation check: `prompt/output/round1-unit-mutation-proof.sh`.
 */

vi.mock("wasp/client/api", () => ({
  api: { get: vi.fn() },
  handleApiError: vi.fn((error: unknown) => error),
}));

const TASK_ID = "task-123";

/** Anchors created during a call, in creation order. */
let anchors: HTMLAnchorElement[] = [];
let clicked: HTMLAnchorElement[] = [];
let createdUrls: Blob[] = [];
let revokedUrls: string[] = [];

function stubBlobResponse(blob: Blob): void {
  vi.mocked(api.get).mockReturnValue({
    blob: () => Promise.resolve(blob),
  } as unknown as ReturnType<typeof api.get>);
}

/** Captured once, so repeated stubbing can never chain onto itself. */
const realCreateElement = document.createElement.bind(document);

/**
 * Installs a recording implementation for one static method of `URL`.
 *
 * Assigned as an own property rather than swapped through `vi.stubGlobal`:
 * jsdom implements neither object-URL method, but `URL` is still the class the
 * rest of the environment constructs, and replacing it wholesale would break
 * anything that does `new URL(...)`.
 */
function stubUrlMethod(
  name: "createObjectURL" | "revokeObjectURL",
  fn: unknown,
) {
  const previous = Object.getOwnPropertyDescriptor(URL, name);
  Object.defineProperty(URL, name, {
    value: fn,
    configurable: true,
    writable: true,
  });
  return () => {
    if (previous === undefined) {
      delete (URL as unknown as Record<string, unknown>)[name];
    } else {
      Object.defineProperty(URL, name, previous);
    }
  };
}

let restoreUrl: (() => void)[] = [];

beforeEach(() => {
  // `mockClear` only forgets calls, so the factory's pass-through
  // implementation of `handleApiError` survives between cases.
  vi.clearAllMocks();
  anchors = [];
  clicked = [];
  createdUrls = [];
  revokedUrls = [];

  vi.spyOn(document, "createElement").mockImplementation(
    (tagName: string): HTMLElement => {
      const element = realCreateElement(tagName);
      if (tagName === "a") {
        const anchor = element as HTMLAnchorElement;
        anchor.click = () => {
          clicked.push(anchor);
        };
        anchors.push(anchor);
      }
      return element;
    },
  );

  restoreUrl = [
    stubUrlMethod("createObjectURL", (blob: Blob) => {
      createdUrls.push(blob);
      return `blob:mock/${createdUrls.length}`;
    }),
    stubUrlMethod("revokeObjectURL", (url: string) => {
      revokedUrls.push(url);
    }),
  ];
});

afterEach(() => {
  vi.mocked(document.createElement).mockRestore();
  for (const restore of restoreUrl) {
    restore();
  }
  vi.unstubAllGlobals();
});

describe("downloadVideoExport", () => {
  it("GETs the task's download endpoint through the authenticated api", async () => {
    stubBlobResponse(new Blob(["bytes"], { type: "video/webm" }));

    await downloadVideoExport({
      taskId: TASK_ID,
      format: EXPORT_FORMATS.webm,
    });

    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith(`/video-export/${TASK_ID}/download`);
  });

  it("hands the received Blob — not the endpoint — to the download anchor", async () => {
    const blob = new Blob(["bytes"], { type: "video/webm" });
    stubBlobResponse(blob);

    await downloadVideoExport({
      taskId: TASK_ID,
      format: EXPORT_FORMATS.webm,
    });

    expect(createdUrls).toEqual([blob]);
    expect(clicked).toHaveLength(1);
    // An `<a href="/video-export/...">` implementation dies here: the anchor
    // must point at the object URL for the bytes already in memory.
    expect(clicked[0].getAttribute("href")).toBe("blob:mock/1");
    expect(clicked[0].getAttribute("href")).not.toContain("/video-export/");
  });

  it("names the file after the task and the format's own extension", async () => {
    for (const format of Object.values(EXPORT_FORMATS)) {
      stubBlobResponse(new Blob(["bytes"]));
      await downloadVideoExport({ taskId: TASK_ID, format });
      const anchor = clicked[clicked.length - 1];
      expect(anchor.getAttribute("download")).toBe(
        `animation-${TASK_ID}.${EXPORT_FORMAT_SPECS[format].fileExtension}`,
      );
    }
  });

  it("revokes the object URL once the click has happened", async () => {
    stubBlobResponse(new Blob(["bytes"]));

    await downloadVideoExport({
      taskId: TASK_ID,
      format: EXPORT_FORMATS.mp4,
    });

    // Leaving it alive would pin the whole video for the page's lifetime.
    expect(revokedUrls).toEqual(["blob:mock/1"]);
  });

  it("maps a transport failure through Wasp's error handler", async () => {
    const failure = new Error("404");
    vi.mocked(api.get).mockReturnValue({
      blob: () => Promise.reject(failure),
    } as unknown as ReturnType<typeof api.get>);

    await expect(
      downloadVideoExport({ taskId: TASK_ID, format: EXPORT_FORMATS.webm }),
    ).rejects.toBe(failure);
    expect(handleApiError).toHaveBeenCalledWith(failure);
    // Nothing was offered to the browser.
    expect(clicked).toHaveLength(0);
    expect(createdUrls).toHaveLength(0);
  });

  it("never navigates the page at the endpoint", async () => {
    const open = vi.fn();
    vi.stubGlobal("open", open);
    stubBlobResponse(new Blob(["bytes"]));

    await downloadVideoExport({
      taskId: TASK_ID,
      format: EXPORT_FORMATS.webm,
    });

    expect(open).not.toHaveBeenCalled();
    for (const anchor of anchors) {
      expect(anchor.getAttribute("href") ?? "").not.toContain("/video-export/");
    }
  });
});
