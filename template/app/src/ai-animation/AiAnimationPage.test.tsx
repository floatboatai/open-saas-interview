import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getHtmlAnimations,
  getVideoExportTasks,
  requestVideoExport,
} from "wasp/client/operations";
import { mockServer, renderInContext } from "wasp/client/test";
import type { HtmlAnimation } from "wasp/entities";
import { demoNavigationitems } from "../client/components/NavBar/constants";
import { Toaster } from "../client/components/ui/toaster";
import { userMenuItems } from "../user/constants";
import { AiAnimationPage } from "./AiAnimationPage";
import { requestAnimationGeneration } from "./generationRequest";
import { PREVIEW_CSP } from "./previewDocument";
import { downloadVideoExport } from "./videoDownloadRequest";
import {
  ARTIFACT_TTL_MS,
  EXPORT_POLL_INTERVAL_MS,
} from "./videoExportConstants";
import { EXPORT_FORMATS } from "./videoExportFormat";
import type { ExportTaskSummary } from "./videoExportOwnership";
import { EXPORT_STATUS } from "./videoExportStatus";

/**
 * Client-side behaviour of the AI animation page.
 *
 * `mockServer()` intercepts the *query* at the HTTP layer, which is the only
 * query mocking Wasp ships. Wasp has no action mock, so the generation
 * request module is replaced with a spy: the page's job here is to render
 * what the generation returns and to react to how it fails, not to exercise
 * the RPC transport.
 *
 * Mutation check: injected into `AiAnimationPage.tsx`, one defect at a time, by
 * `prompt/output/round1-unit-mutation-proof.sh` (log: same name, `.log`), which
 * restores the file and re-verifies green after each injection.
 */

vi.mock("./generationRequest", () => ({
  requestAnimationGeneration: vi.fn(),
}));

/**
 * The download is a `fetch` + object-URL dance the page must not re-implement;
 * mocking the module is what lets the page's contract with it — "call it once,
 * with this task and this task's own format" — be asserted directly.
 */
vi.mock("./videoDownloadRequest", () => ({
  downloadVideoExport: vi.fn(),
}));

/**
 * Only the *action* is replaced; the queries keep their real identity so that
 * `mockQuery`, which reads a query's `.route`, still works.
 *
 * The action has to be spied rather than answered over HTTP: a generated action
 * awaits `registerActionDone`, which in turn awaits `queryClientInitialized` —
 * a promise the generated app entry point resolves and a unit test never does.
 * Called for real here, `requestVideoExport` would resolve its request and then
 * hang forever, so nothing after the `await` in the page would ever run.
 */
vi.mock("wasp/client/operations", async (importOriginal) => ({
  ...(await importOriginal<typeof import("wasp/client/operations")>()),
  requestVideoExport: vi.fn(),
}));

const { server, mockQuery } = mockServer();

/** How many times the export task list has been read off the server. */
let taskListReads = 0;

server.events.on("request:start", ({ request }) => {
  if (new URL(request.url).pathname === getVideoExportTasks.route.path) {
    taskListReads += 1;
  }
});

// The page polls the export list on every render path, so every test needs the
// route answered. Cases that care override this with their own `mockQuery`,
// which msw prefers because `server.use` prepends.
beforeEach(() => {
  taskListReads = 0;
  mockQuery(getVideoExportTasks, []);
});

const GENERATED_HTML =
  "<!DOCTYPE html><html><head><style>body{margin:0}</style></head>" +
  '<body><div id="stage">bouncing ball</div><script>const a = 1;</script></body></html>';

function animation(overrides: Partial<HtmlAnimation> = {}): HtmlAnimation {
  return {
    id: "animation-1",
    createdAt: new Date("2026-01-02T03:04:05.000Z"),
    userId: "user-1",
    prompt: "a bouncing ball",
    html: GENERATED_HTML,
    ...overrides,
  };
}

function renderPage() {
  return renderInContext(
    <>
      <AiAnimationPage />
      <Toaster />
    </>,
  );
}

function parseSrcDoc(iframe: HTMLIFrameElement): Document {
  return new DOMParser().parseFromString(iframe.srcdoc, "text/html");
}

/**
 * Read the sandbox tokens from the attribute rather than the `DOMTokenList`
 * reflection, so the assertion is about what is actually serialized into the
 * DOM and does not depend on the host's `DOMTokenList` implementation.
 */
function sandboxTokens(iframe: HTMLIFrameElement): string[] {
  const attribute = iframe.getAttribute("sandbox");
  if (attribute === null) {
    return [];
  }
  return attribute.split(/\s+/).filter((token) => token.length > 0);
}

/** The CSP meta must come before anything the document could load. */
function cspMetaPrecedesEveryResource(doc: Document): boolean {
  const all = Array.from(doc.querySelectorAll("*"));
  const metaIndex = all.findIndex(
    (el) =>
      el.tagName === "META" &&
      el.getAttribute("http-equiv") === "Content-Security-Policy",
  );
  if (metaIndex === -1) {
    return false;
  }
  const firstResource = all.findIndex((el) =>
    ["SCRIPT", "LINK", "IMG", "STYLE"].includes(el.tagName),
  );
  return firstResource === -1 || metaIndex < firstResource;
}

async function generate(
  result: ReturnType<typeof renderPage>,
  prompt = "a bouncing ball",
) {
  fireEvent.change(result.getByLabelText("Describe your animation"), {
    target: { value: prompt },
  });
  fireEvent.click(result.getByRole("button", { name: /generate animation/i }));
}

describe("AiAnimationPage preview isolation", () => {
  it("renders the generated document in a script-only sandboxed frame", async () => {
    vi.mocked(requestAnimationGeneration).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    // Token-set equality, not substring matching: an extra token such as
    // `allow-same-origin` would hand the frame the host's origin.
    expect(sandboxTokens(iframe)).toEqual(["allow-scripts"]);
  });

  it("injects the CSP before any resource element in the previewed document", async () => {
    vi.mocked(requestAnimationGeneration).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    const previewed = parseSrcDoc(iframe);
    expect(
      previewed.querySelectorAll('meta[http-equiv="Content-Security-Policy"]'),
    ).toHaveLength(1);
    expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
    expect(
      previewed
        .querySelector('meta[http-equiv="Content-Security-Policy"]')
        ?.getAttribute("content"),
    ).toBe(PREVIEW_CSP);
    expect(previewed.querySelector("#stage")?.textContent).toBe(
      "bouncing ball",
    );
  });

  it("does not render a preview before anything has been generated", () => {
    mockQuery(getHtmlAnimations, []);
    const result = renderPage();
    expect(result.container.querySelector("iframe")).toBeNull();
  });
});

describe("AiAnimationPage error handling", () => {
  it("points an out-of-credits user at the pricing page", async () => {
    vi.mocked(requestAnimationGeneration).mockRejectedValue(
      Object.assign(
        new Error("User has no subscription and is out of credits"),
        {
          statusCode: 402,
        },
      ),
    );
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    const link = await result.findByRole("link", {
      name: /go to pricing page/i,
    });
    expect(link).toHaveAttribute("href", "/pricing");
    expect(result.container.querySelector("iframe")).toBeNull();
  });

  it("surfaces any other failure without pointing at pricing", async () => {
    vi.mocked(requestAnimationGeneration).mockRejectedValue(
      Object.assign(new Error("The model did not return an HTML document"), {
        statusCode: 500,
      }),
    );
    mockQuery(getHtmlAnimations, []);

    const result = renderPage();
    await generate(result);

    expect(
      await result.findByText("The model did not return an HTML document"),
    ).toBeInTheDocument();
    expect(
      result.queryByRole("link", { name: /go to pricing page/i }),
    ).toBeNull();
    expect(result.container.querySelector("iframe")).toBeNull();
  });
});

describe("AiAnimationPage history", () => {
  it("lists the user's saved animations", async () => {
    vi.mocked(requestAnimationGeneration).mockResolvedValue(GENERATED_HTML);
    mockQuery(getHtmlAnimations, [
      animation({ id: "a", prompt: "a bouncing ball" }),
      animation({ id: "b", prompt: "a spinning cube" }),
    ]);

    const result = renderPage();

    expect(await result.findByText("a bouncing ball")).toBeInTheDocument();
    expect(result.getByText("a spinning cube")).toBeInTheDocument();
  });

  it("replays a saved animation through the same isolated preview", async () => {
    vi.mocked(requestAnimationGeneration).mockResolvedValue(
      "<html>other</html>",
    );
    mockQuery(getHtmlAnimations, [
      animation({ id: "a", prompt: "a bouncing ball" }),
    ]);

    const result = renderPage();
    const replay = await result.findByRole("button", { name: /replay/i });
    fireEvent.click(replay);

    const iframe = await waitFor(() => {
      const found = result.container.querySelector("iframe");
      expect(found).not.toBeNull();
      return found as HTMLIFrameElement;
    });

    expect(sandboxTokens(iframe)).toEqual(["allow-scripts"]);
    const previewed = parseSrcDoc(iframe);
    expect(cspMetaPrecedesEveryResource(previewed)).toBe(true);
    expect(previewed.querySelector("#stage")?.textContent).toBe(
      "bouncing ball",
    );
  });

  it("tells a user with no history that there is nothing yet", async () => {
    mockQuery(getHtmlAnimations, []);
    const result = renderPage();
    expect(
      await result.findByText("You have not generated any animations yet."),
    ).toBeInTheDocument();
  });
});

/**
 * Video export controls (C-46, C-63).
 *
 * Everything below is an *observation* matrix rather than a re-statement of the
 * predicates: for each task state the suite asserts what a user can see and
 * press, so the page is free to change how it derives that as long as the
 * offered actions stay right. The one contract asserted directly is the page's
 * call into the download module — the page must not re-implement it, and must
 * pass the task's *own* format rather than whatever the select happens to show.
 */
describe("AiAnimationPage export controls", () => {
  const NOW_ISH = new Date();
  const later = (offsetMs: number) => new Date(NOW_ISH.getTime() + offsetMs);

  function exportTask(
    overrides: Partial<ExportTaskSummary> = {},
  ): ExportTaskSummary {
    return {
      id: "task-1",
      animationId: "a",
      status: EXPORT_STATUS.succeeded,
      format: EXPORT_FORMATS.webm,
      attemptCount: 1,
      failureReason: null,
      videoBytes: 1024,
      artifactExpiresAt: later(ARTIFACT_TTL_MS),
      updatedAt: NOW_ISH,
      createdAt: NOW_ISH,
      ...overrides,
    };
  }

  const ROWS: readonly {
    name: string;
    task: ExportTaskSummary | null;
    status: RegExp;
    offersDownload: boolean;
    submitLabel: string | null;
    extraText: string | null;
  }[] = [
    {
      name: "an animation that has never been exported",
      task: null,
      status: /Not exported/,
      offersDownload: false,
      submitLabel: "Export video",
      extraText: null,
    },
    {
      name: "a queued export",
      task: exportTask({
        status: EXPORT_STATUS.queued,
        videoBytes: null,
        artifactExpiresAt: null,
      }),
      status: /Queued/,
      offersDownload: false,
      submitLabel: null,
      extraText: null,
    },
    {
      name: "an export being rendered",
      task: exportTask({
        status: EXPORT_STATUS.processing,
        videoBytes: null,
        artifactExpiresAt: null,
      }),
      status: /Rendering/,
      offersDownload: false,
      submitLabel: null,
      extraText: null,
    },
    {
      name: "a ready WebM export",
      task: exportTask(),
      status: /Ready/,
      offersDownload: true,
      submitLabel: "Export again",
      extraText: null,
    },
    {
      // Tasks are per (animation, format) now: the MP4 task shows in the
      // history with its download, while the submit row follows the *selected*
      // format — WEBM by default, which has no task yet.
      name: "a ready MP4 export",
      task: exportTask({ format: EXPORT_FORMATS.mp4 }),
      status: /Ready/,
      offersDownload: true,
      submitLabel: "Export video",
      extraText: null,
    },
    {
      name: "a succeeded export whose artifact has expired",
      task: exportTask({ artifactExpiresAt: later(-1) }),
      status: /Ready/,
      offersDownload: false,
      submitLabel: "Export again",
      extraText: "This export has expired — you can start it again.",
    },
    {
      name: "a succeeded export with no artifact recorded at all",
      task: exportTask({ artifactExpiresAt: null, videoBytes: null }),
      status: /Ready/,
      offersDownload: false,
      submitLabel: "Export again",
      extraText: "This export has expired — you can start it again.",
    },
    {
      name: "a failed export",
      task: exportTask({
        status: EXPORT_STATUS.failed,
        videoBytes: null,
        artifactExpiresAt: null,
        failureReason:
          "Rendering this animation took too long and was stopped.",
      }),
      status: /Failed/,
      offersDownload: false,
      submitLabel: "Export again",
      extraText: "Rendering this animation took too long and was stopped.",
    },
    {
      name: "a failed export with no reason recorded",
      task: exportTask({
        status: EXPORT_STATUS.failed,
        videoBytes: null,
        artifactExpiresAt: null,
        failureReason: null,
      }),
      status: /Failed/,
      offersDownload: false,
      submitLabel: "Export again",
      extraText: "The export failed.",
    },
  ];

  beforeEach(() => {
    // A rejection installed by one case must not leak into the next.
    vi.mocked(downloadVideoExport).mockReset();
    vi.mocked(downloadVideoExport).mockResolvedValue(undefined);
    vi.mocked(requestVideoExport).mockReset();
    vi.mocked(requestVideoExport).mockResolvedValue(undefined);
    mockQuery(getHtmlAnimations, [animation({ id: "a" })]);
  });

  const DOWNLOAD = { name: /download/i } as const;
  const SUBMIT = { name: /export (video|again)/i } as const;

  for (const row of ROWS) {
    it(`offers the right actions for ${row.name}`, async () => {
      if (row.task !== null) {
        mockQuery(getVideoExportTasks, [row.task]);
      }

      const result = renderPage();
      await result.findByText("a bouncing ball");
      await waitFor(() => {
        expect(result.getByText(row.status)).toBeInTheDocument();
      });

      expect(result.queryByRole("button", DOWNLOAD) !== null).toBe(
        row.offersDownload,
      );

      const submit = result.queryByRole("button", SUBMIT);
      if (row.submitLabel === null) {
        expect(submit).toBeNull();
      } else {
        expect(submit).toHaveTextContent(row.submitLabel);
      }

      if (row.extraText !== null) {
        expect(result.getByText(row.extraText)).toBeInTheDocument();
      }
    });
  }

  it("offers exactly the canonical set of formats", async () => {
    const result = renderPage();
    const select = await result.findByLabelText("Video format");
    const options = Array.from(
      select.querySelectorAll("option"),
      (option) => option.value,
    );
    // Equality, not containment: an option the server would reject, or a
    // missing one, is the defect this catches.
    expect(options).toEqual(Object.values(EXPORT_FORMATS));
  });

  it("downloads through the download module, with the task's own format", async () => {
    // The task is MP4 while the select still shows the first format, so a page
    // that passed the select's value instead would fail here.
    mockQuery(getVideoExportTasks, [
      exportTask({ id: "task-9", format: EXPORT_FORMATS.mp4 }),
    ]);

    const result = renderPage();
    fireEvent.click(await result.findByRole("button", DOWNLOAD));

    await waitFor(() => {
      expect(downloadVideoExport).toHaveBeenCalledTimes(1);
    });
    expect(downloadVideoExport).toHaveBeenCalledWith({
      taskId: "task-9",
      format: EXPORT_FORMATS.mp4,
    });
  });

  it("reports a failed download without losing the button", async () => {
    vi.mocked(downloadVideoExport).mockRejectedValue(
      new Error("Export not found"),
    );
    mockQuery(getVideoExportTasks, [exportTask()]);

    const result = renderPage();
    fireEvent.click(await result.findByRole("button", DOWNLOAD));

    expect(await result.findByText("Export not found")).toBeInTheDocument();
    // A failure that disabled the button forever would strand the user.
    expect(result.getByRole("button", DOWNLOAD)).toBeEnabled();
  });

  it("submits the animation and the selected format", async () => {
    const result = renderPage();
    const select = await result.findByLabelText("Video format");
    fireEvent.change(select, { target: { value: EXPORT_FORMATS.mp4 } });
    fireEvent.click(result.getByRole("button", SUBMIT));

    await waitFor(() => {
      expect(requestVideoExport).toHaveBeenCalledTimes(1);
    });
    expect(requestVideoExport).toHaveBeenCalledWith({
      animationId: "a",
      format: EXPORT_FORMATS.mp4,
    });
  });

  it("re-reads the task list once a submission is accepted", async () => {
    const result = renderPage();
    const submit = await result.findByRole("button", SUBMIT);
    const before = await waitFor(() => {
      expect(taskListReads).toBeGreaterThan(0);
      return taskListReads;
    });

    fireEvent.click(submit);

    // The row the submission creates is only visible after a re-read: without
    // it the button would look inert until the poll interval elapsed.
    await waitFor(() => {
      expect(taskListReads).toBeGreaterThan(before);
    });
  });

  it("surfaces a refused submission and lets the user try again", async () => {
    vi.mocked(requestVideoExport).mockRejectedValue(
      new Error("An export for this animation is already running."),
    );

    const result = renderPage();
    fireEvent.click(await result.findByRole("button", SUBMIT));

    expect(
      await result.findByText(
        "An export for this animation is already running.",
      ),
    ).toBeInTheDocument();
    expect(result.getByRole("button", SUBMIT)).toBeEnabled();
  });

  it("keeps each animation's controls independent", async () => {
    mockQuery(getHtmlAnimations, [
      animation({ id: "a", prompt: "a bouncing ball" }),
      animation({ id: "b", prompt: "a spinning cube" }),
    ]);
    mockQuery(getVideoExportTasks, [
      exportTask({ id: "task-a", animationId: "a" }),
    ]);

    const result = renderPage();
    await result.findByText("a spinning cube");
    await waitFor(() => {
      expect(result.getAllByLabelText("Video format")).toHaveLength(2);
    });

    // The task belongs to one animation, so only that one may offer a
    // download; a page keying the lookup on anything but `animationId` would
    // show two, or none.
    expect(result.getAllByRole("button", DOWNLOAD)).toHaveLength(1);
    expect(result.getAllByText(/Not exported/)).toHaveLength(1);
  });
});

/**
 * Export progress polling (C-47).
 *
 * Nothing else in this file would notice if the poll were switched off: every
 * other case reads the list once, at mount, and then drives the page by
 * clicking. So the assertions here are about the passage of time alone — no
 * interaction happens between the two reads, which is the whole point, since a
 * status written by the job is never accompanied by a user action.
 *
 * The interval is asserted as a boundary rather than as "eventually more than
 * one read": a page polling ten times a second would satisfy the loose version
 * while hammering the server. What this cannot see is *where* the number came
 * from — a literal `5000` behaves identically — so the value-source half of
 * C-47 is checked at the source level by `tools/check-video-wiring.mjs` (14).
 */
describe("AiAnimationPage export polling", () => {
  /**
   * `shouldAdvanceTime` is not optional here: msw answers the mocked query
   * through the real network stack, which needs its own timers to run. With a
   * frozen clock the very first read never resolves and the case times out
   * before it can assert anything about polling.
   *
   * The cost is that real time keeps leaking into the fake clock, so the
   * "not yet" assertion is made half an interval in rather than one
   * millisecond short of it — a margin no amount of scheduling jitter crosses,
   * and still far tighter than any plausible wrong interval.
   */
  const startFakeClock = () => vi.useFakeTimers({ shouldAdvanceTime: true });

  beforeEach(() => {
    mockQuery(getHtmlAnimations, [animation({ id: "a" })]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("re-reads the export task list once per canonical interval, with no user action", async () => {
    startFakeClock();

    const result = renderPage();
    const before = await waitFor(() => {
      expect(taskListReads).toBeGreaterThan(0);
      return taskListReads;
    });

    // Half an interval in, the list has not been re-read. Without this half a
    // page polling ten times a second would satisfy the case below.
    await vi.advanceTimersByTimeAsync(EXPORT_POLL_INTERVAL_MS / 2);
    expect(taskListReads).toBe(before);

    // Crossing the boundary produces one more read...
    await vi.advanceTimersByTimeAsync(EXPORT_POLL_INTERVAL_MS / 2);
    await waitFor(() => {
      expect(taskListReads).toBe(before + 1);
    });

    // ...and the poll keeps running rather than firing once.
    await vi.advanceTimersByTimeAsync(EXPORT_POLL_INTERVAL_MS);
    await waitFor(() => {
      expect(taskListReads).toBe(before + 2);
    });

    result.unmount();
  });

  it("shows a status written by the job without the user touching anything", async () => {
    startFakeClock();

    // The first poll finds nothing; by the second the job has queued a task.
    // A page that only re-read on click would still say "Not exported".
    mockQuery(getVideoExportTasks, []);
    const result = renderPage();
    await waitFor(() => {
      expect(result.getByText(/Not exported/)).toBeInTheDocument();
    });

    mockQuery(getVideoExportTasks, [
      {
        id: "task-polled",
        animationId: "a",
        status: EXPORT_STATUS.processing,
        format: EXPORT_FORMATS.mp4,
        attemptCount: 1,
        failureReason: null,
        videoBytes: null,
        artifactExpiresAt: null,
        updatedAt: new Date(),
        createdAt: new Date(),
      } satisfies ExportTaskSummary,
    ]);

    await vi.advanceTimersByTimeAsync(EXPORT_POLL_INTERVAL_MS);
    await waitFor(() => {
      expect(result.getByText(/Rendering/)).toBeInTheDocument();
    });

    result.unmount();
  });
});

describe("AiAnimationPage navigation wiring", () => {
  it("is reachable from the demo navigation", () => {
    expect(
      demoNavigationitems.some((item) => item.to === "/ai-animation"),
    ).toBe(true);
  });

  it("is reachable from the authenticated user menu", () => {
    const entry = userMenuItems.find((item) => item.to === "/ai-animation");
    expect(entry).toBeDefined();
    expect(entry?.isAuthRequired).toBe(true);
    expect(entry?.isAdminOnly).toBe(false);
  });
});
