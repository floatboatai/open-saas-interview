#!/usr/bin/env node
/**
 * G-RENDER: the video export capability's behavioural gate.
 *
 * Every other gate in this design reads text — types, ASTs, formatting, pure
 * logic. None of them can tell a recording of a moving animation from a
 * recording of a black rectangle, and none of them notices a transcode that
 * silently produces zero bytes or a Chromium that is never closed. That is
 * this gate's entire reason to exist, which is why it drives a *real* headless
 * Chromium and the *real* bundled ffmpeg, and why it imports the production
 * modules rather than re-implementing what they do:
 *
 *   template/app/src/ai-animation/videoRender.ts
 *   template/app/src/ai-animation/videoTranscode.ts
 *   template/app/src/ai-animation/renderMutex.ts
 *
 * All three are leaf modules with no relative imports (C-28), so Node's native
 * type stripping loads them as they are. The imports are dynamic rather than
 * static for one specific reason: assertion (10) has to load the transcoder in
 * a child process *after* installing a resolver hook, and a static import
 * would have run first.
 *
 * The constants and the format specs come from `videoExportConstants.ts` and
 * `videoExportFormat.ts` for the same reason the suites do: a threshold copied
 * into this file would be a second authority that keeps passing after C-52 or
 * C-58 changes.
 *
 * Usage:
 *   node tools/check-render.mjs                  # the gate; exit 0 = pass
 *   node tools/check-render.mjs --case=<name>    # internal child modes
 *
 * Assertions (1)-(11) are the enumeration in the design document's gate table;
 * each reports independently, so one failure never hides another.
 */
import { Buffer } from "node:buffer";
import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve as resolvePath } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = resolvePath(dirname(fileURLToPath(import.meta.url)), "..");
const AI_DIR = join(REPO_ROOT, "template/app/src/ai-animation");

const MODULE = {
  render: join(AI_DIR, "videoRender.ts"),
  transcode: join(AI_DIR, "videoTranscode.ts"),
  mutex: join(AI_DIR, "renderMutex.ts"),
  constants: join(AI_DIR, "videoExportConstants.ts"),
  format: join(AI_DIR, "videoExportFormat.ts"),
  failure: join(AI_DIR, "videoExportFailure.ts"),
};

const load = (key) => import(pathToFileURL(MODULE[key]).href);

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * The two documents differ in exactly one thing: whether anything moves.
 *
 * Same viewport, same palette, same elements, same four external resources —
 * so the byte-size comparison in assertion (4) measures motion and nothing
 * else. Were the static version a blank page, the comparison would pass for a
 * renderer that recorded a black screen with a single coloured pixel.
 *
 * The four external resources — stylesheet, script, image, fetch — are what
 * assertion (1) counts. `.invalid` is reserved by RFC 2606 and never resolves,
 * so a gate run that somehow lost its request interception would fail rather
 * than quietly reach the network.
 */
const FIXTURE_HEAD = `
  <meta charset="utf-8" />
  <link rel="stylesheet" href="https://blocked.invalid/theme.css" />
  <script src="https://blocked.invalid/analytics.js"></script>
`;

const FIXTURE_BODY_TAIL = `
  <img src="https://blocked.invalid/pixel.png" alt="" width="8" height="8" />
  <script>fetch("https://blocked.invalid/api/ping").catch(() => {});</script>
`;

const PALETTE = `
  body { margin: 0; background: #101a2b; overflow: hidden; }
  .stage { position: relative; width: 100vw; height: 100vh; }
  .ball {
    position: absolute; top: 40%; left: 0;
    width: 22vw; height: 22vw; border-radius: 50%;
    background: linear-gradient(135deg, #ff5f6d, #ffc371);
  }
  .bar {
    position: absolute; bottom: 0; left: 0; height: 18vh; width: 100vw;
    background: repeating-linear-gradient(
      90deg, #38f9d7 0 4vw, #43e97b 4vw 8vw
    );
  }
`;

const animatedHtml = () => `<!DOCTYPE html><html><head>${FIXTURE_HEAD}<style>
  ${PALETTE}
  .ball { animation: across 1.2s linear infinite alternate; }
  .bar { animation: slide 0.8s linear infinite; }
  @keyframes across {
    from { transform: translate3d(0, 0, 0) scale(1); }
    to { transform: translate3d(78vw, -30vh, 0) scale(1.6); }
  }
  @keyframes slide {
    from { transform: translate3d(0, 0, 0); }
    to { transform: translate3d(8vw, 0, 0); }
  }
</style></head><body>
  <div class="stage"><div class="ball"></div><div class="bar"></div></div>
  ${FIXTURE_BODY_TAIL}
</body></html>`;

const staticHtml = () => `<!DOCTYPE html><html><head>${FIXTURE_HEAD}<style>
  ${PALETTE}
</style></head><body>
  <div class="stage"><div class="ball"></div><div class="bar"></div></div>
  ${FIXTURE_BODY_TAIL}
</body></html>`;

// ---------------------------------------------------------------------------
// Environment probes
// ---------------------------------------------------------------------------

/**
 * How many entries `os.tmpdir()` holds right now.
 *
 * The whole directory is the sampling surface, so another process creating a
 * temp file inside a sampling window would skew the difference (Backlog B-15
 * records that trade-off and why the alternative was rejected). Measured at 0
 * drift on this machine.
 */
// Only this capability's own scratch directories are counted, not every entry
// in the shared temp directory. Counting everything made the C-03 assertions
// report a leak whenever any *unrelated* process created a temp file during the
// render window — a false positive that costs the check its authority. The
// narrowing loses nothing real: `wasp-video-render-` and `wasp-video-transcode-`
// are the only prefixes the production code ever creates (videoRender.ts:78,
// videoTranscode.ts:129), so a leak is necessarily inside this set.
const TMP_PREFIX = "wasp-video-";
const tmpEntryCount = () =>
  readdirSync(tmpdir()).filter((entry) => entry.startsWith(TMP_PREFIX)).length;

/** Every live descendant process of this one whose command looks like Chromium. */
function chromiumDescendants() {
  const listing = execFileSync("ps", ["-eo", "pid=,ppid=,comm="], {
    encoding: "utf8",
  });
  const rows = [];
  for (const line of listing.split("\n")) {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (match !== null) {
      rows.push({
        pid: Number(match[1]),
        ppid: Number(match[2]),
        comm: match[3],
      });
    }
  }
  const byParent = new Map();
  for (const row of rows) {
    const siblings = byParent.get(row.ppid) ?? [];
    siblings.push(row);
    byParent.set(row.ppid, siblings);
  }
  const found = [];
  const queue = [process.pid];
  const seen = new Set(queue);
  while (queue.length > 0) {
    for (const child of byParent.get(queue.shift()) ?? []) {
      if (seen.has(child.pid)) {
        continue;
      }
      seen.add(child.pid);
      queue.push(child.pid);
      if (/chrom|headless_shell/i.test(child.comm)) {
        found.push(`${String(child.pid)} ${child.comm}`);
      }
    }
  }
  return found;
}

/**
 * The same probe, but given a moment to settle.
 *
 * `browser.close()` returns when Chromium has been asked to exit, not when the
 * OS has reaped it, so an immediate sample would report leftovers that are
 * merely on their way out. Polling turns "not yet gone" into a pass and "never
 * goes" — the leak C-27 is about — into a failure.
 */
async function chromiumDescendantsAfterSettling(timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  let found = chromiumDescendants();
  while (found.length > 0 && Date.now() < deadline) {
    await sleep(250);
    found = chromiumDescendants();
  }
  return found;
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const failures = [];
const notes = [];

function assert(id, condition, message) {
  if (condition) {
    notes.push(`  ok  (${id}) ${message}`);
    return true;
  }
  failures.push(`(${id}) ${message}`);
  return false;
}

/**
 * Runs one group of assertions.
 *
 * A throw inside the group fails that group and nothing else, and it is
 * reported once per assertion the group would have judged — an assertion that
 * never got to run has not passed, and saying so under its own number is what
 * lets a reader (and the injection proof) tell which of the eleven is
 * unaccounted for.
 */
async function step(ids, body) {
  try {
    await body();
  } catch (error) {
    const detail = error instanceof Error ? error.stack : String(error);
    for (const id of ids) {
      failures.push(`(${id}) never reached a verdict: ${detail}`);
    }
  }
}

/**
 * Which of C-12's eight rows an error maps to.
 *
 * `readFailureCode` is private to the module — deliberately, since nothing in
 * production needs the code back once the message exists. So the code is
 * recovered by inverting `toReadableFailureReason`, which has the side benefit
 * of judging the mapping the users actually see rather than the tag the
 * adapter attached: an error tagged correctly but mapped to the wrong row
 * would still fail here.
 */
function failureRowOf(
  { EXPORT_FAILURE_REASON, toReadableFailureReason },
  error,
) {
  const reason = toReadableFailureReason(error);
  return (
    Object.keys(EXPORT_FAILURE_REASON).find(
      (code) => EXPORT_FAILURE_REASON[code] === reason,
    ) ?? null
  );
}

const bytesAt = (bytes, offset, expected) =>
  expected.every((value, index) => bytes[offset + index] === value);

const hex = (bytes, offset, length) =>
  Array.from(bytes.slice(offset, offset + length), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join(" ");

// ---------------------------------------------------------------------------
// Child modes
// ---------------------------------------------------------------------------

/**
 * Assertion (8): a machine with no browser binary.
 *
 * Run as a child with `PLAYWRIGHT_BROWSERS_PATH` pointing at an empty
 * directory, which is what an install that never ran `npx playwright install`
 * looks like. The parent asserts the exit code and the wording; this side only
 * has to fail honestly.
 */
async function caseBrowserMissing() {
  const constants = await load("constants");
  const { renderAnimationVideo } = await load("render");
  try {
    await renderAnimationVideo({
      html: staticHtml(),
      width: constants.EXPORT_VIDEO_WIDTH,
      height: constants.EXPORT_VIDEO_HEIGHT,
      recordingMs: constants.EXPORT_RECORDING_MS,
      budgetMs: constants.EXPORT_JOB_TIMEOUT_MS,
    });
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
  console.error(
    "the render succeeded, so this environment still had a browser binary",
  );
  process.exit(3);
}

/**
 * Assertion (10), missing-binary half: ffmpeg is installed nowhere.
 *
 * The production transcoder is loaded unmodified; only the *installer* package
 * it asks for the binary's path is redirected, to a stub reporting a path that
 * does not exist. That is what a broken install looks like from inside the
 * module, and it is the one thing that cannot be provoked in-process — the
 * path is read at import time.
 */
async function caseFfmpegMissing({ hookPath, bytesPath }) {
  const { register } = await import("node:module");
  register(pathToFileURL(hookPath).href);

  const { readFile } = await import("node:fs/promises");
  const format = await load("format");
  const constants = await load("constants");
  const failure = await load("failure");
  const { transcodeVideo } = await load("transcode");
  const spec = format.EXPORT_FORMAT_SPECS[format.EXPORT_FORMATS.mp4];

  const bytes = await readFile(bytesPath);
  const before = tmpEntryCount();
  let verdict;
  try {
    const output = await transcodeVideo({
      bytes,
      ffmpegArgs: spec.ffmpegArgs,
      fileExtension: spec.fileExtension,
      budgetMs: constants.EXPORT_JOB_TIMEOUT_MS,
    });
    verdict = { threw: false, byteLength: output.byteLength };
  } catch (error) {
    verdict = { threw: true, row: failureRowOf(failure, error) };
  }
  verdict.tmpDelta = tmpEntryCount() - before;
  console.log(JSON.stringify(verdict));
}

// ---------------------------------------------------------------------------
// The gate
// ---------------------------------------------------------------------------

async function main() {
  const constants = await load("constants");
  const format = await load("format");
  const failure = await load("failure");
  const { EXPORT_FAILURE_CODE } = failure;
  const { renderAnimationVideo } = await load("render");
  const { transcodeVideo } = await load("transcode");
  const { runExclusive } = await load("mutex");

  const MP4 = format.EXPORT_FORMAT_SPECS[format.EXPORT_FORMATS.mp4];
  const WEBM = format.EXPORT_FORMAT_SPECS[format.EXPORT_FORMATS.webm];
  const renderArgs = {
    width: constants.EXPORT_VIDEO_WIDTH,
    height: constants.EXPORT_VIDEO_HEIGHT,
    recordingMs: constants.EXPORT_RECORDING_MS,
    budgetMs: constants.EXPORT_JOB_TIMEOUT_MS,
  };

  const scratch = mkdtempSync(join(tmpdir(), "check-render-gate-"));

  /**
   * Assertion (9)'s sampling window opens here — *before* the recording, not
   * before the transcode. Playwright writes its recording into `os.tmpdir()`,
   so a window that started after the render would say nothing about whether
   * the render side cleaned up (C-03 binds both sides).
   */
  const tmpBaseline = tmpEntryCount();

  let recorded = null;
  await step(["1", "2", "3", "5", "6"], async () => {
    const startedAt = Date.now();
    recorded = await renderAnimationVideo({
      html: animatedHtml(),
      ...renderArgs,
    });
    const elapsedMs = Date.now() - startedAt;

    assert(
      "1",
      recorded.blockedRequestCount >= 4,
      `the fixture's four external resources were intercepted (blocked ${String(recorded.blockedRequestCount)}, C-24)`,
    );
    assert(
      "2",
      bytesAt(recorded.bytes, 0, WEBM.magicBytes),
      `the recording starts with the WebM signature (got ${hex(recorded.bytes, 0, 4)}, C-23/C-29)`,
    );
    assert(
      "3",
      recorded.bytes.byteLength > 0 &&
        recorded.bytes.byteLength <= constants.EXPORT_VIDEO_MAX_BYTES,
      `the recording is within (0, EXPORT_VIDEO_MAX_BYTES] (${String(recorded.bytes.byteLength)} bytes, C-29)`,
    );
    assert(
      "5",
      elapsedMs <= constants.EXPORT_JOB_TIMEOUT_MS,
      `one render fits inside the attempt budget (${String(elapsedMs)} ms, C-21)`,
    );
    const leftover = await chromiumDescendantsAfterSettling();
    assert(
      "6",
      leftover.length === 0,
      `no Chromium process outlives the render (${leftover.join(", ") || "none"}, C-27)`,
    );
  });

  await step(["9"], async () => {
    if (recorded === null) {
      throw new Error("nothing was recorded, so there is nothing to transcode");
    }
    const converted = await transcodeVideo({
      bytes: recorded.bytes,
      ffmpegArgs: MP4.ffmpegArgs,
      fileExtension: MP4.fileExtension,
      budgetMs: constants.EXPORT_JOB_TIMEOUT_MS,
    });
    assert(
      "9",
      bytesAt(converted, MP4.magicOffset, MP4.magicBytes),
      `the MP4 transcoded from *this* recording carries \`ftyp\` at offset ${String(MP4.magicOffset)} (got ${hex(converted, MP4.magicOffset, 4)}, C-29/C-59)`,
    );
    assert(
      "9",
      converted.byteLength > 0 &&
        converted.byteLength <= constants.EXPORT_VIDEO_MAX_BYTES,
      `the MP4 is within (0, EXPORT_VIDEO_MAX_BYTES] (${String(converted.byteLength)} bytes, C-29)`,
    );
    const delta = tmpEntryCount() - tmpBaseline;
    assert(
      "9",
      delta === 0,
      `render and transcode left nothing behind in ${tmpdir()} (delta ${String(delta)}, C-03)`,
    );
  });

  await step(["4"], async () => {
    if (recorded === null) {
      throw new Error("nothing was recorded to compare against");
    }
    const still = await renderAnimationVideo({
      html: staticHtml(),
      ...renderArgs,
    });
    // The one assertion in this gate that distinguishes "recorded the
    // animation" from "recorded a still frame of it". Measured 4.2x in
    // experiment E-C; the threshold is half that, so ordinary encoder jitter
    // does not decide the verdict.
    assert(
      "4",
      recorded.bytes.byteLength >= 2 * still.bytes.byteLength,
      `the animated fixture records at least twice the static one (${String(recorded.bytes.byteLength)} vs ${String(still.bytes.byteLength)} bytes)`,
    );
  });

  await step(["7"], async () => {
    // A shorter window than a real export uses: what is being judged is
    // whether the two intervals touch, and every millisecond of recording is
    // a millisecond of Chromium on the machine running this gate.
    const CONCURRENT_RECORDING_MS = 1500;
    const intervals = [];
    const once = (label) =>
      runExclusive(async () => {
        const enteredAt = Date.now();
        await renderAnimationVideo({
          html: animatedHtml(),
          ...renderArgs,
          recordingMs: CONCURRENT_RECORDING_MS,
        });
        intervals.push({ label, enteredAt, leftAt: Date.now() });
      });

    await Promise.all([once("a"), once("b")]);
    intervals.sort((left, right) => left.enteredAt - right.enteredAt);
    const [first, second] = intervals;
    assert(
      "7",
      intervals.length === 2 && second.enteredAt >= first.leftAt,
      `two concurrent real renders did not overlap (${intervals.map((i) => `${i.label}:${String(i.enteredAt)}-${String(i.leftAt)}`).join(" ")}, C-20)`,
    );
  });

  await step(["11.i", "11.ii", "11.iii", "11.iv"], async () => {
    // Far less budget than one recording needs, so the adapter must give up
    // before opening the recording window rather than run it to the end.
    const SHORT_BUDGET_MS = 200;
    const before = tmpEntryCount();
    const startedAt = Date.now();
    let thrown = null;
    try {
      await renderAnimationVideo({
        html: animatedHtml(),
        ...renderArgs,
        budgetMs: SHORT_BUDGET_MS,
      });
    } catch (error) {
      thrown = error;
    }
    const elapsedMs = Date.now() - startedAt;

    assert(
      "11.i",
      thrown !== null &&
        failureRowOf(failure, thrown) === EXPORT_FAILURE_CODE.renderTimeout,
      `an exhausted budget throws an error C-12 maps to "render timeout" (got ${thrown === null ? "no error" : String(failureRowOf(failure, thrown))}, C-21)`,
    );
    const leftover = await chromiumDescendantsAfterSettling();
    assert(
      "11.ii",
      leftover.length === 0,
      `the abandoned attempt left no Chromium behind (${leftover.join(", ") || "none"}, C-27)`,
    );
    assert(
      "11.iii",
      elapsedMs < constants.EXPORT_RECORDING_MS,
      `the attempt stopped early instead of running the recording window out (${String(elapsedMs)} ms vs ${String(constants.EXPORT_RECORDING_MS)} ms, C-21)`,
    );
    const delta = tmpEntryCount() - before;
    assert(
      "11.iv",
      delta === 0,
      `the render's failure path removed its scratch directory (delta ${String(delta)}, C-03)`,
    );
  });

  await step(["10.a"], async () => {
    // (a) ffmpeg runs and refuses the input. The bytes are deliberately not a
    // video: what is judged is the *failure* path, and an encoder that exits
    // non-zero must surface as an error rather than as zero bytes.
    const before = tmpEntryCount();
    let thrown = null;
    let returned = null;
    try {
      returned = await transcodeVideo({
        bytes: Buffer.from("this is not a video container"),
        ffmpegArgs: MP4.ffmpegArgs,
        fileExtension: MP4.fileExtension,
        budgetMs: constants.EXPORT_JOB_TIMEOUT_MS,
      });
    } catch (error) {
      thrown = error;
    }
    assert(
      "10.a",
      thrown !== null &&
        failureRowOf(failure, thrown) === EXPORT_FAILURE_CODE.transcodeFailed,
      `a non-zero ffmpeg exit throws instead of returning bytes (got ${thrown === null ? `${String(returned?.byteLength)} bytes` : String(failureRowOf(failure, thrown))}, C-12)`,
    );
    const delta = tmpEntryCount() - before;
    assert(
      "10.a",
      delta === 0,
      `the transcoder's failure path removed its scratch directory (delta ${String(delta)}, C-03)`,
    );
  });

  await step(["10.b"], async () => {
    if (recorded === null) {
      throw new Error("nothing was recorded to feed the missing-binary case");
    }
    const bytesPath = join(scratch, "recorded.webm");
    writeFileSync(bytesPath, recorded.bytes);
    const stubPath = join(scratch, "ffmpeg-installer-stub.mjs");
    writeFileSync(
      stubPath,
      `export default { path: ${JSON.stringify(join(scratch, "no-such-ffmpeg"))} };\n`,
    );
    const hookPath = join(scratch, "missing-ffmpeg-hook.mjs");
    writeFileSync(
      hookPath,
      `const STUB = ${JSON.stringify(pathToFileURL(stubPath).href)};\n` +
        `export function resolve(specifier, context, next) {\n` +
        `  if (specifier === "@ffmpeg-installer/ffmpeg") {\n` +
        `    return { url: STUB, shortCircuit: true, format: "module" };\n` +
        `  }\n` +
        `  return next(specifier, context);\n` +
        `}\n`,
    );

    const child = spawnSync(
      process.execPath,
      [
        fileURLToPath(import.meta.url),
        "--case=ffmpeg-missing",
        `--hook=${hookPath}`,
        `--bytes=${bytesPath}`,
      ],
      { encoding: "utf8" },
    );
    let verdict = null;
    try {
      verdict = JSON.parse(child.stdout.trim().split("\n").pop() ?? "");
    } catch {
      failures.push(
        `(10.b) the missing-binary child produced no verdict: ${child.stdout}${child.stderr}`,
      );
      return;
    }
    assert(
      "10.b",
      verdict.threw === true &&
        verdict.row === EXPORT_FAILURE_CODE.transcodeUnavailable,
      `a missing ffmpeg binary throws an error C-12 maps to "transcode unavailable" (got ${JSON.stringify(verdict)})`,
    );
    assert(
      "10.b",
      verdict.tmpDelta === 0,
      `the missing-binary path removed its scratch directory (delta ${String(verdict.tmpDelta)}, C-03)`,
    );
  });

  await step(["8"], async () => {
    // An install that never ran `npx playwright install` — the browsers path
    // exists and is empty. The child has to fail loudly, and the message has
    // to carry the command that fixes it (C-43).
    const emptyBrowsers = join(scratch, "empty-browsers");
    mkdirSync(emptyBrowsers, { recursive: true });
    const child = spawnSync(
      process.execPath,
      [fileURLToPath(import.meta.url), "--case=browser-missing"],
      {
        encoding: "utf8",
        env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: emptyBrowsers },
      },
    );
    const output = `${child.stdout}${child.stderr}`;
    assert(
      "8",
      child.status === 1,
      `a missing browser binary ends the run with exit code 1 (got ${String(child.status)}, C-43)`,
    );
    assert(
      "8",
      output.includes("npx playwright install chromium"),
      `the failure states the install command verbatim (C-43)`,
    );
  });

  rmSync(scratch, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------

const args = new Map(
  process.argv.slice(2).map((arg) => {
    const [key, ...rest] = arg.replace(/^--/, "").split("=");
    return [key, rest.join("=")];
  }),
);

if (args.get("case") === "browser-missing") {
  await caseBrowserMissing();
} else if (args.get("case") === "ffmpeg-missing") {
  await caseFfmpegMissing({
    hookPath: args.get("hook"),
    bytesPath: args.get("bytes"),
  });
} else {
  await main();
  if (failures.length > 0) {
    console.error("G-RENDER (video export) failed:\n");
    for (const failure of failures) {
      console.error(`  ${failure}`);
    }
    console.error(`\n${String(failures.length)} violation(s).`);
    process.exit(1);
  }
  console.log("G-RENDER (video export) passed:\n");
  for (const note of notes) {
    console.log(note);
  }
}
