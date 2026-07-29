#!/usr/bin/env node
/**
 * G-WIRING for the video export capability: assert that the production call
 * sites actually use the deterministic core and the single render/transcode
 * adapters that the unit suites cover, and that no artifact byte is written
 * back to the persistence layer.
 *
 * The unit suites prove `fencedExportTaskUpdateArgs` is correct; they say
 * nothing about whether the job calls it. Type checking proves the job
 * compiles; it says nothing about whether the render happened outside the
 * mutex. This script covers exactly that link and nothing else: a green run
 * means the call sites are wired to the canonical implementations, not that
 * the runtime behaviour is correct. Runtime facts -- that nothing touches the
 * disk, that a real browser produces a real container -- belong to G-RENDER.
 *
 * Every check below carries its own file set, taken verbatim from the
 * completion discipline table. A check is applied to the files listed for it
 * and to no others: widening a set would make several of these permanently red
 * against code the corresponding clause does not govern (check (5) against
 * `videoExportStatus.ts`, which *defines* the status literals, is the standard
 * example), and narrowing one would let a new violation in through the gap.
 *
 * Assertions are made against the TypeScript AST rather than against text
 * wherever the clause is about structure -- "this expression is the first
 * argument of that call" is not something a regular expression can say, and
 * the text-shaped versions of these checks are exactly the toothless forms the
 * design document forbids.
 *
 * Usage: node tools/check-video-wiring.mjs   (exit code 0 = pass)
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AI_DIR = "template/app/src/ai-animation";

const OPERATIONS = `${AI_DIR}/operations.ts`;
const JOB = `${AI_DIR}/videoExportJob.ts`;
const DOWNLOAD_API = `${AI_DIR}/videoDownloadApi.ts`;
const WASP_SPEC = `${AI_DIR}/ai-animation.wasp.ts`;
const SCHEMA = "template/app/schema.prisma";

/**
 * The commit the implementation loop started from (design doc W-30). Written
 * as a fixed literal on purpose: `HEAD` would move with every commit the loop
 * makes, and a moving baseline cannot answer "did *this* capability add it?".
 */
const BASELINE_SHA = "e6696759d0c8333b9ab5f3bf37457d2a39c8a291";

/** The seven ownership constructors enumerated by C-14. */
const OWNERSHIP_MODULE = "./videoExportOwnership";
const OWNERSHIP_EXPORTS = new Set([
  "ownedAnimationArgs",
  "ownedExportTasksQueryArgs",
  "ownedExportTaskArgs",
  "ownedExportTaskByAnimationArgs",
  "ownedInFlightTasksArgs",
  "ownedExportTaskUpsertArgs",
  "fencedExportTaskUpdateArgs",
]);

const CONSTANTS_MODULE = "./videoExportConstants";

/** The two entity accessors checks (1) and (2) are about, in either casing. */
const TASK_ENTITY = new Set(["videoexporttask"]);
const ANIMATION_ENTITY = new Set(["htmlanimation"]);

/** The render and transcode adapters, by exported function name (C-20, C-26). */
const ADAPTER_FUNCTIONS = new Set(["renderAnimationVideo", "transcodeVideo"]);

/** Other feature directories, enumerated by C-44. */
const OTHER_FEATURES = [
  "payment",
  "file-upload",
  "demo-ai-app",
  "admin",
  "analytics",
  "auth",
  "landing-page",
  "user",
];

// ---------------------------------------------------------------------------
// Source handling
// ---------------------------------------------------------------------------

const sourceCache = new Map();

function parseFile(relativePath) {
  const cached = sourceCache.get(relativePath);
  if (cached !== undefined) {
    return cached;
  }
  const text = readFileSync(join(REPO_ROOT, relativePath), "utf8");
  const parsed = ts.createSourceFile(
    relativePath,
    text,
    ts.ScriptTarget.Latest,
    // Parent pointers: checks (13) and (17) ask where a call sits relative to
    // an enclosing callback or branch, which is a question about ancestors.
    true,
    relativePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  sourceCache.set(relativePath, parsed);
  return parsed;
}

function walk(node, visit) {
  visit(node);
  ts.forEachChild(node, (child) => walk(child, visit));
}

function collect(node, predicate) {
  const found = [];
  walk(node, (candidate) => {
    if (predicate(candidate)) {
      found.push(candidate);
    }
  });
  return found;
}

/** `localName -> module specifier` for every import binding in the file. */
function importBindings(sourceFile) {
  const bindings = new Map();
  walk(sourceFile, (node) => {
    if (!ts.isImportDeclaration(node)) {
      return;
    }
    if (!ts.isStringLiteral(node.moduleSpecifier)) {
      return;
    }
    const specifier = node.moduleSpecifier.text;
    const clause = node.importClause;
    if (clause === undefined) {
      return;
    }
    if (clause.name !== undefined) {
      bindings.set(clause.name.text, specifier);
    }
    const named = clause.namedBindings;
    if (named !== undefined && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        bindings.set(element.name.text, specifier);
      }
    }
    if (named !== undefined && ts.isNamespaceImport(named)) {
      bindings.set(named.name.text, specifier);
    }
  });
  return bindings;
}

/**
 * Every module specifier the file depends on, in source order.
 *
 * Export declarations count. `export { chromium } from "playwright"` loads
 * playwright exactly as `import { chromium } from "playwright"` does, and it
 * re-exports the binding besides -- so a re-export is the *stronger* form of
 * the dependency the import bans exist to forbid, not a weaker one worth
 * excusing. Matching only `ImportDeclaration` let that form through every
 * caller of `forbidImports`, while `forbidStringLiterals` skipped it as well
 * on the grounds that "the import bans are separate checks with their own file
 * sets" -- true of imports, but nothing was checking the re-export.
 */
function moduleSpecifiers(sourceFile) {
  return collect(
    sourceFile,
    (node) =>
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier),
  ).map((node) => node.moduleSpecifier.text);
}

function lineOf(node) {
  const sourceFile = node.getSourceFile();
  return (
    sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
  );
}

function textOf(node) {
  return node.getText(node.getSourceFile());
}

/** Every `*.ts` / `*.tsx` under the feature directory, minus `exclude`. */
function aiFiles({ exclude = [], only = null } = {}) {
  const excluded = new Set(exclude);
  return readdirSync(join(REPO_ROOT, AI_DIR))
    .filter((name) => name.endsWith(".ts") || name.endsWith(".tsx"))
    .filter((name) => (only === null ? true : only(name)))
    .filter((name) => !excluded.has(name))
    .sort()
    .map((name) => `${AI_DIR}/${name}`);
}

const isTestFile = (name) =>
  name.endsWith(".test.ts") || name.endsWith(".test.tsx");

// ---------------------------------------------------------------------------
// Check plumbing
// ---------------------------------------------------------------------------

const failures = [];
let currentCheck = null;

function check(id, title, body) {
  currentCheck = { id, title };
  body();
  currentCheck = null;
}

function fail(where, message) {
  failures.push(`(${currentCheck.id}) ${where}: ${message}`);
}

function failAt(relativePath, node, message) {
  fail(`${relativePath}:${lineOf(node)}`, message);
}

// ---------------------------------------------------------------------------
// Shared AST predicates
// ---------------------------------------------------------------------------

/**
 * The entity a Prisma-shaped call is addressed to, or null.
 *
 * Deliberately method-agnostic: the receiver is whatever precedes the entity
 * accessor and the method is whatever follows it, so `findFirst`, `updateMany`,
 * `upsert`, `count` and anything else Prisma grows later are all caught by the
 * same rule. A whitelist of method names -- the shape this check used to have
 * -- has zero discriminating power against the methods nobody remembered.
 */
function entityCallTarget(node) {
  if (
    !ts.isCallExpression(node) ||
    !ts.isPropertyAccessExpression(node.expression)
  ) {
    return null;
  }
  const receiver = node.expression.expression;
  const accessor = ts.isPropertyAccessExpression(receiver)
    ? receiver.name.text
    : ts.isIdentifier(receiver)
      ? receiver.text
      : null;
  if (accessor === null) {
    return null;
  }
  const normalized = accessor.toLowerCase();
  if (TASK_ENTITY.has(normalized)) {
    return { entity: "videoExportTask", method: node.expression.name.text };
  }
  if (ANIMATION_ENTITY.has(normalized)) {
    return { entity: "htmlAnimation", method: node.expression.name.text };
  }
  return null;
}

/** Whether `node` is a call to `name`, imported from `module`. */
function isCallTo(node, name, bindings, module) {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === name &&
    bindings.get(name) === module
  );
}

/** Whether `node` is a call to any of the ownership constructors (C-14). */
function ownershipCall(node, bindings) {
  if (!ts.isCallExpression(node) || !ts.isIdentifier(node.expression)) {
    return null;
  }
  const name = node.expression.text;
  if (!OWNERSHIP_EXPORTS.has(name)) {
    return null;
  }
  if (bindings.get(name) !== OWNERSHIP_MODULE) {
    return null;
  }
  return name;
}

/** Walks up from `node`, returning the first ancestor `predicate` accepts. */
function findAncestor(node, predicate) {
  let current = node.parent;
  while (current !== undefined) {
    if (predicate(current)) {
      return current;
    }
    current = current.parent;
  }
  return undefined;
}

/** Whether `ancestor` is on `node`'s parent chain. */
function isWithin(node, ancestor) {
  return (
    findAncestor(node, (candidate) => candidate === ancestor) !== undefined
  );
}

/** Import or re-export declarations in `relativePath` whose specifier `matches`. */
function forbidImports(relativePath, matches, describe) {
  const sourceFile = parseFile(relativePath);
  for (const specifier of moduleSpecifiers(sourceFile)) {
    if (matches(specifier)) {
      fail(relativePath, `${describe} (depends on "${specifier}")`);
    }
  }
}

/** String literals in `relativePath` whose text `matches`. */
function forbidStringLiterals(relativePath, matches, describe) {
  const sourceFile = parseFile(relativePath);
  for (const node of collect(
    sourceFile,
    (candidate) =>
      ts.isStringLiteral(candidate) ||
      ts.isNoSubstitutionTemplateLiteral(candidate),
  )) {
    // An import specifier is a string literal too, and the import bans are
    // separate checks with their own file sets.
    if (
      ts.isImportDeclaration(node.parent) ||
      ts.isExportDeclaration(node.parent)
    ) {
      continue;
    }
    if (matches(node.text)) {
      failAt(relativePath, node, `${describe} ("${node.text}")`);
    }
  }
}

// ---------------------------------------------------------------------------
// (1) Every entity call takes an ownership constructor's result
// ---------------------------------------------------------------------------

check("1", "entity access goes through the ownership constructors", () => {
  for (const relativePath of [OPERATIONS, JOB, DOWNLOAD_API]) {
    const sourceFile = parseFile(relativePath);
    const bindings = importBindings(sourceFile);
    for (const node of collect(
      sourceFile,
      (candidate) => entityCallTarget(candidate) !== null,
    )) {
      const target = entityCallTarget(node);
      const first = node.arguments[0];
      if (first === undefined) {
        failAt(
          relativePath,
          node,
          `${target.entity}.${target.method}() is called with no arguments; C-14 requires an ownership constructor's result`,
        );
        continue;
      }
      if (ownershipCall(first, bindings) === null) {
        failAt(
          relativePath,
          node,
          `${target.entity}.${target.method}() takes \`${textOf(first)}\` as its first argument; C-14 requires the whole argument to be a call to one of the seven constructors in ${OWNERSHIP_MODULE}`,
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------
// (2) No direct Prisma client access on the export path
// ---------------------------------------------------------------------------

check("2", "no direct prisma client access (C-39)", () => {
  const forbidden = new Set(["videoexporttask", "htmlanimation", "user"]);
  for (const relativePath of [OPERATIONS, JOB, DOWNLOAD_API]) {
    const sourceFile = parseFile(relativePath);
    for (const node of collect(sourceFile, ts.isPropertyAccessExpression)) {
      if (
        !ts.isIdentifier(node.expression) ||
        node.expression.text !== "prisma"
      ) {
        continue;
      }
      if (forbidden.has(node.name.text.toLowerCase())) {
        failAt(
          relativePath,
          node,
          `\`prisma.${node.name.text}\` bypasses the operation's entity context (C-39)`,
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------
// (3) The retry decision has exactly one home
// ---------------------------------------------------------------------------

check("3", "the job delegates the retry decision (C-08)", () => {
  const sourceFile = parseFile(JOB);
  const calls = collect(
    sourceFile,
    (node) =>
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "decideExportOutcome",
  );
  if (calls.length === 0) {
    fail(
      JOB,
      "does not call `decideExportOutcome`; C-08 makes it the only place the retry decision is taken",
    );
  }
  const comparisons = new Set([
    ts.SyntaxKind.LessThanToken,
    ts.SyntaxKind.LessThanEqualsToken,
    ts.SyntaxKind.GreaterThanToken,
    ts.SyntaxKind.GreaterThanEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ]);
  for (const node of collect(sourceFile, ts.isBinaryExpression)) {
    if (!comparisons.has(node.operatorToken.kind)) {
      continue;
    }
    const mentionsAttempts = [node.left, node.right].some((side) =>
      /\battemptCount\b/.test(textOf(side)),
    );
    if (mentionsAttempts) {
      failAt(
        JOB,
        node,
        `\`${textOf(node)}\` re-decides the attempt budget here; C-08 puts that decision in \`decideExportOutcome\` alone`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// (4) Playwright has exactly one importer
// ---------------------------------------------------------------------------

check("4", "playwright is confined to the render adapter (C-22)", () => {
  for (const relativePath of aiFiles({ exclude: ["videoRender.ts"] })) {
    forbidImports(
      relativePath,
      (specifier) =>
        specifier === "playwright" || specifier.startsWith("playwright/"),
      "only videoRender.ts may import playwright (C-22)",
    );
  }
});

// ---------------------------------------------------------------------------
// (5) Status literals have exactly one home
// ---------------------------------------------------------------------------

check("5", "status strings come from the status module (C-04)", () => {
  const statuses = new Set(["queued", "processing", "succeeded", "failed"]);
  for (const relativePath of aiFiles({
    exclude: ["videoExportStatus.ts"],
    only: (name) => !isTestFile(name),
  })) {
    forbidStringLiterals(
      relativePath,
      (text) => statuses.has(text),
      "status literals belong to videoExportStatus.ts (C-04)",
    );
  }
});

// ---------------------------------------------------------------------------
// (6) The pg-boss declaration is complete and literal-free
// ---------------------------------------------------------------------------

check(
  "6",
  "the job declares all four pg-boss settings by reference (C-38, C-52)",
  () => {
    const sourceFile = parseFile(WASP_SPEC);
    const bindings = importBindings(sourceFile);
    const expected = [
      "expireInMinutes",
      "retryBackoff",
      "retryDelay",
      "retryLimit",
    ];

    const executorOptions = collect(
      sourceFile,
      (node) =>
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "performExecutorOptions",
    );
    if (executorOptions.length !== 1) {
      fail(
        WASP_SPEC,
        `expected exactly one \`performExecutorOptions\` (C-38), found ${executorOptions.length}`,
      );
      return;
    }
    const pgBoss = collect(
      executorOptions[0],
      (node) =>
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "pgBoss",
    );
    if (
      pgBoss.length !== 1 ||
      !ts.isObjectLiteralExpression(pgBoss[0].initializer)
    ) {
      fail(
        WASP_SPEC,
        "`performExecutorOptions` carries no `pgBoss` object literal (C-38)",
      );
      return;
    }

    const properties = pgBoss[0].initializer.properties;
    const keys = properties
      .map((property) =>
        ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)
          ? property.name.text
          : null,
      )
      .filter((key) => key !== null);
    const sorted = [...keys].sort();
    if (
      sorted.length !== expected.length ||
      sorted.some((key, index) => key !== expected[index])
    ) {
      fail(
        WASP_SPEC,
        `pgBoss keys are [${sorted.join(", ")}]; C-38 enumerates exactly [${expected.join(", ")}] -- pg-boss silently ignores unknown keys and coerces the ones left out`,
      );
    }
    if (keys.includes("expireIn")) {
      fail(
        WASP_SPEC,
        "`expireIn` is the deprecated spelling; C-38 requires `expireInMinutes`",
      );
    }
    for (const property of properties) {
      if (!ts.isPropertyAssignment(property)) {
        continue;
      }
      const value = property.initializer;
      const name = ts.isIdentifier(property.name)
        ? property.name.text
        : textOf(property.name);
      if (!ts.isIdentifier(value)) {
        failAt(
          WASP_SPEC,
          value,
          `\`${name}\` is set to \`${textOf(value)}\`; C-52 requires an identifier imported from ${CONSTANTS_MODULE}`,
        );
        continue;
      }
      if (bindings.get(value.text) !== CONSTANTS_MODULE) {
        failAt(
          WASP_SPEC,
          value,
          `\`${name}\` is set to \`${value.text}\`, which is not imported from ${CONSTANTS_MODULE} (C-52)`,
        );
      }
    }
  },
);

// ---------------------------------------------------------------------------
// (7a) No cross-feature imports, outside the enumerated pre-existing exception
// ---------------------------------------------------------------------------

check("7a", "no cross-feature imports (C-44)", () => {
  // `operations.ts`, `persistence.ts` and `persistence.test.ts` already import
  // `../payment/credits` on lines this capability may not touch (C-45), so the
  // clause judges them by (7b) -- "did *this* capability add one?" -- instead.
  for (const relativePath of aiFiles({
    exclude: ["operations.ts", "persistence.ts", "persistence.test.ts"],
  })) {
    forbidImports(
      relativePath,
      (specifier) =>
        OTHER_FEATURES.some(
          (feature) =>
            specifier.startsWith(`../${feature}/`) ||
            specifier === `../${feature}`,
        ),
      "cross-feature import (C-44)",
    );
  }
});

// ---------------------------------------------------------------------------
// (7b) ... and none added to the excluded files either
// ---------------------------------------------------------------------------

check(
  "7b",
  "no cross-feature import and no credits access added since the baseline (C-35, C-44)",
  () => {
    let diff;
    try {
      diff = execFileSync(
        "git",
        ["diff", "--unified=0", BASELINE_SHA, "--", `${AI_DIR}/`],
        { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
      );
    } catch (error) {
      fail(
        AI_DIR,
        `could not diff against the baseline ${BASELINE_SHA}: ${error.message}`,
      );
      return;
    }
    const added = diff
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1));
    for (const line of added) {
      for (const feature of OTHER_FEATURES) {
        if (
          line.includes(`../${feature}/`) ||
          line.includes(`"../${feature}"`)
        ) {
          fail(
            AI_DIR,
            `an added line imports another feature (C-44): ${line.trim()}`,
          );
        }
      }
      if (/\bcredits\b/.test(line)) {
        fail(AI_DIR, `an added line touches credits (C-35): ${line.trim()}`);
      }
    }
  },
);

// ---------------------------------------------------------------------------
// (8) The download endpoint scopes its lookup to the caller
// ---------------------------------------------------------------------------

check(
  "8",
  "the download endpoint looks the task up by owner (C-14, C-17)",
  () => {
    const sourceFile = parseFile(DOWNLOAD_API);
    const bindings = importBindings(sourceFile);
    const lookups = collect(sourceFile, (node) => {
      const target = entityCallTarget(node);
      return (
        target !== null &&
        target.entity === "videoExportTask" &&
        target.method === "findFirst"
      );
    });
    if (lookups.length === 0) {
      fail(DOWNLOAD_API, "does not look the task up at all (C-17)");
      return;
    }
    for (const node of lookups) {
      const first = node.arguments[0];
      if (
        first === undefined ||
        ownershipCall(first, bindings) !== "ownedExportTaskArgs"
      ) {
        failAt(
          DOWNLOAD_API,
          node,
          `findFirst takes \`${first === undefined ? "" : textOf(first)}\`; C-17 requires \`ownedExportTaskArgs(...)\` so that somebody else's task is indistinguishable from a missing one`,
        );
      }
    }
  },
);

// ---------------------------------------------------------------------------
// (9) Formats are looked up, never branched on
// ---------------------------------------------------------------------------

check("9", "formats come from the format table (C-56, C-58)", () => {
  const formats = new Set(["webm", "mp4"]);
  for (const relativePath of aiFiles({
    exclude: ["videoExportFormat.ts"],
    only: (name) => !isTestFile(name),
  })) {
    forbidStringLiterals(
      relativePath,
      (text) => formats.has(text),
      "format literals belong to videoExportFormat.ts (C-56)",
    );
    const sourceFile = parseFile(relativePath);
    for (const node of collect(sourceFile, ts.isBinaryExpression)) {
      const comparison =
        node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
        node.operatorToken.kind === ts.SyntaxKind.ExclamationEqualsEqualsToken;
      if (comparison && /^(\w+\.)?format$/.test(textOf(node.left))) {
        failAt(
          relativePath,
          node,
          `\`${textOf(node)}\` branches on the format; C-58 requires a table lookup`,
        );
      }
    }
    for (const node of collect(sourceFile, ts.isSwitchStatement)) {
      if (/^(\w+\.)?format$/.test(textOf(node.expression))) {
        failAt(
          relativePath,
          node,
          `\`switch (${textOf(node.expression)})\` branches on the format; C-58 requires a table lookup`,
        );
      }
    }
  }
});

// ---------------------------------------------------------------------------
// (10) ffmpeg and process spawning have exactly one importer
// ---------------------------------------------------------------------------

check("10", "ffmpeg is confined to the transcode adapter (C-59, C-60)", () => {
  const forbidden = new Set([
    "@ffmpeg-installer/ffmpeg",
    "child_process",
    "node:child_process",
  ]);
  for (const relativePath of aiFiles({ exclude: ["videoTranscode.ts"] })) {
    forbidImports(
      relativePath,
      (specifier) => forbidden.has(specifier),
      "only videoTranscode.ts may spawn ffmpeg (C-59, C-60)",
    );
  }
});

// ---------------------------------------------------------------------------
// (11) Artifacts never reach the persistence layer
// ---------------------------------------------------------------------------

check(
  "11",
  "no artifact bytes in the database and no filesystem access (C-01, C-03)",
  () => {
    const schema = readFileSync(join(REPO_ROOT, SCHEMA), "utf8");
    const match = schema.match(/model\s+VideoExportTask\s*\{([\s\S]*?)\n\}/);
    if (match === null) {
      fail(SCHEMA, "no `model VideoExportTask` block found");
    } else if (/\bBytes\b/.test(match[1])) {
      fail(
        SCHEMA,
        "`model VideoExportTask` declares a `Bytes` column; C-01 keeps the video out of the database",
      );
    }

    const forbidden = new Set([
      "fs",
      "node:fs",
      "fs/promises",
      "node:fs/promises",
    ]);
    for (const relativePath of aiFiles({
      exclude: ["videoRender.ts", "videoTranscode.ts"],
    })) {
      forbidImports(
        relativePath,
        (specifier) => forbidden.has(specifier),
        "only the render and transcode adapters may touch the filesystem (C-03)",
      );
    }
  },
);

// ---------------------------------------------------------------------------
// (12) The byte-holding store never enters the client bundle
// ---------------------------------------------------------------------------

check("12", "the artifact store stays server-side (C-61)", () => {
  const files = [
    ...aiFiles({ only: (name) => name.endsWith(".tsx") }),
    `${AI_DIR}/videoDownloadRequest.ts`,
  ];
  for (const relativePath of files) {
    forbidImports(
      relativePath,
      (specifier) => specifier === "./videoArtifactStore",
      "client code must not import the module that holds video bytes (C-61)",
    );
  }
});

// ---------------------------------------------------------------------------
// (13) Render and transcode both happen inside the one mutex region
// ---------------------------------------------------------------------------

check("13", "the heavy work is wrapped by the render mutex (C-20)", () => {
  const sourceFile = parseFile(JOB);
  const bindings = importBindings(sourceFile);
  const exclusive = collect(sourceFile, (node) =>
    isCallTo(node, "runExclusive", bindings, "./renderMutex"),
  );
  if (exclusive.length !== 1) {
    fail(
      JOB,
      `expected exactly one \`runExclusive(...)\` call (C-20), found ${exclusive.length}`,
    );
    return;
  }
  const callback = exclusive[0].arguments[0];
  if (
    callback === undefined ||
    !(ts.isArrowFunction(callback) || ts.isFunctionExpression(callback))
  ) {
    fail(
      JOB,
      "`runExclusive` is not given an inline callback, so its region cannot be checked (C-20)",
    );
    return;
  }
  for (const node of collect(
    sourceFile,
    (candidate) =>
      ts.isCallExpression(candidate) &&
      ts.isIdentifier(candidate.expression) &&
      ADAPTER_FUNCTIONS.has(candidate.expression.text),
  )) {
    if (!isWithin(node, callback.body)) {
      failAt(
        JOB,
        node,
        `\`${node.expression.text}(...)\` runs outside the \`runExclusive\` region; C-20 keeps Chromium and ffmpeg under the same slot`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// (14) The poll interval is the declared constant
// ---------------------------------------------------------------------------

/**
 * Two obligations, and the first one is the one that bites.
 *
 * Checking only "wherever `refetchInterval` appears, it is the constant" passes
 * vacuously the moment someone deletes the option: no property assignment, no
 * finding, gate green, and the page silently stops showing a status the job
 * wrote. So existence is checked first, against the query it belongs to — the
 * export task list must be read with a polling option — and only then is the
 * value's provenance checked. The behavioural half (a poll actually fires, one
 * interval apart) lives in `AiAnimationPage.test.tsx`; a source check cannot
 * see it, just as that suite cannot see where the number came from.
 */
const POLLED_QUERY = "getVideoExportTasks";
const OPERATIONS_MODULE = "wasp/client/operations";

check(
  "14",
  "the export task list polls, on the declared constant (C-47, C-52)",
  () => {
    const requireConstant = (relativePath, bindings, value) => {
      if (!ts.isIdentifier(value)) {
        failAt(
          relativePath,
          value,
          `\`refetchInterval\` is set to \`${textOf(value)}\`; C-52 requires an identifier imported from ${CONSTANTS_MODULE}`,
        );
        return;
      }
      if (bindings.get(value.text) !== CONSTANTS_MODULE) {
        failAt(
          relativePath,
          value,
          `\`refetchInterval\` is set to \`${value.text}\`, which is not imported from ${CONSTANTS_MODULE} (C-47)`,
        );
      }
    };

    let polledQueryReads = 0;
    for (const relativePath of aiFiles({
      only: (name) => name.endsWith(".tsx") && !isTestFile(name),
    })) {
      const sourceFile = parseFile(relativePath);
      const bindings = importBindings(sourceFile);

      // (a) existence: every read of the export task list must poll.
      for (const call of collect(sourceFile, (candidate) =>
        isCallTo(candidate, "useQuery", bindings, OPERATIONS_MODULE),
      )) {
        const [query, , options] = call.arguments;
        if (
          query === undefined ||
          !ts.isIdentifier(query) ||
          query.text !== POLLED_QUERY
        ) {
          continue;
        }
        polledQueryReads += 1;
        const property =
          options !== undefined && ts.isObjectLiteralExpression(options)
            ? options.properties.find(
                (candidate) =>
                  ts.isPropertyAssignment(candidate) &&
                  ts.isIdentifier(candidate.name) &&
                  candidate.name.text === "refetchInterval",
              )
            : undefined;
        if (property === undefined) {
          failAt(
            relativePath,
            call,
            `\`${POLLED_QUERY}\` is read without a \`refetchInterval\`, so a status written by the job would never reach the page (C-47)`,
          );
          continue;
        }
        requireConstant(relativePath, bindings, property.initializer);
      }

      // (b) provenance: and no other poll may carry a hand-written number.
      for (const node of collect(
        sourceFile,
        (candidate) =>
          ts.isPropertyAssignment(candidate) &&
          ts.isIdentifier(candidate.name) &&
          candidate.name.text === "refetchInterval",
      )) {
        requireConstant(relativePath, bindings, node.initializer);
      }
    }

    if (polledQueryReads === 0) {
      fail(
        AI_DIR,
        `no \`useQuery(${POLLED_QUERY}, ...)\` call found in any page; C-47 requires the export task list to be polled`,
      );
    }
  },
);

// ---------------------------------------------------------------------------
// (15) The job writes the task row only through the fence
// ---------------------------------------------------------------------------

check("15", "every task write in the job is fenced (C-65)", () => {
  const sourceFile = parseFile(JOB);
  const bindings = importBindings(sourceFile);
  const forbiddenMethods = new Set([
    "update",
    "upsert",
    "delete",
    "create",
    "deleteMany",
    "createMany",
  ]);
  for (const node of collect(
    sourceFile,
    (candidate) => entityCallTarget(candidate) !== null,
  )) {
    const target = entityCallTarget(node);
    if (target.entity !== "videoExportTask") {
      continue;
    }
    if (forbiddenMethods.has(target.method)) {
      failAt(
        JOB,
        node,
        `\`videoExportTask.${target.method}(...)\` writes the row unfenced; C-65 allows only \`updateMany\` with \`fencedExportTaskUpdateArgs\``,
      );
      continue;
    }
    if (target.method !== "updateMany") {
      continue;
    }
    const first = node.arguments[0];
    if (
      first === undefined ||
      ownershipCall(first, bindings) !== "fencedExportTaskUpdateArgs"
    ) {
      failAt(
        JOB,
        node,
        `updateMany takes \`${first === undefined ? "" : textOf(first)}\`; C-65 requires \`fencedExportTaskUpdateArgs(...)\` so a superseded run affects zero rows`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// (16) Render parameters are named constants, never literals
// ---------------------------------------------------------------------------

check(
  "16",
  "render and transcode arguments come from the constants module (C-26, C-52)",
  () => {
    const sourceFile = parseFile(JOB);
    const bindings = importBindings(sourceFile);
    for (const node of collect(
      sourceFile,
      (candidate) =>
        ts.isCallExpression(candidate) &&
        ts.isIdentifier(candidate.expression) &&
        ADAPTER_FUNCTIONS.has(candidate.expression.text),
    )) {
      for (const argument of node.arguments) {
        for (const literal of collect(argument, ts.isNumericLiteral)) {
          failAt(
            JOB,
            literal,
            `\`${node.expression.text}(...)\` is given the literal \`${textOf(literal)}\`; C-52 requires the value to be named in ${CONSTANTS_MODULE}`,
          );
        }
        for (const identifier of collect(argument, ts.isIdentifier)) {
          // Only SCREAMING_SNAKE names are constants; `animation`, `spec` and
          // `remainingMs` are ordinary locals and are not what C-52 governs.
          if (!/^[A-Z][A-Z0-9_]*$/.test(identifier.text)) {
            continue;
          }
          if (bindings.get(identifier.text) !== CONSTANTS_MODULE) {
            failAt(
              JOB,
              identifier,
              `\`${identifier.text}\` is passed to \`${node.expression.text}(...)\` but is not imported from ${CONSTANTS_MODULE} (C-26, C-52)`,
            );
          }
        }
      }
    }
  },
);

// ---------------------------------------------------------------------------
// (17) The row is written before the store, and only if the row was written
// ---------------------------------------------------------------------------

check(
  "17",
  "the artifact is stored only after the row says succeeded (C-65)",
  () => {
    const sourceFile = parseFile(JOB);
    const bindings = importBindings(sourceFile);

    const puts = collect(
      sourceFile,
      (node) =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "put" &&
        ts.isIdentifier(node.expression.expression) &&
        node.expression.expression.text === "artifactStore",
    );
    if (puts.length !== 1) {
      fail(
        JOB,
        `expected exactly one \`artifactStore.put(...)\` call (C-65), found ${puts.length}`,
      );
      return;
    }
    const put = puts[0];

    // The `updateMany` that sets `succeeded`, and the variable holding its result.
    const succeededUpdates = collect(sourceFile, (node) => {
      const target = entityCallTarget(node);
      if (
        target === null ||
        target.entity !== "videoExportTask" ||
        target.method !== "updateMany"
      ) {
        return false;
      }
      const first = node.arguments[0];
      return (
        first !== undefined &&
        ownershipCall(first, bindings) === "fencedExportTaskUpdateArgs" &&
        /EXPORT_STATUS\.succeeded/.test(textOf(first))
      );
    });
    if (succeededUpdates.length !== 1) {
      fail(
        JOB,
        `expected exactly one fenced \`updateMany\` setting \`succeeded\` (C-65), found ${succeededUpdates.length}`,
      );
      return;
    }
    const update = succeededUpdates[0];

    if (update.getStart() > put.getStart()) {
      failAt(
        JOB,
        put,
        "the artifact is stored before the row is written; C-65 requires row first, store second",
      );
    }

    const declaration = findAncestor(update, ts.isVariableDeclaration);
    const resultName =
      declaration !== undefined && ts.isIdentifier(declaration.name)
        ? declaration.name.text
        : null;
    if (resultName === null) {
      failAt(
        JOB,
        update,
        "the fenced `updateMany`'s result is discarded, so nothing can condition the store on it (C-65)",
      );
      return;
    }

    const guard = findAncestor(
      put,
      (node) =>
        ts.isIfStatement(node) &&
        new RegExp(`\\b${resultName}\\s*\\.\\s*count\\b`).test(
          textOf(node.expression),
        ),
    );
    if (guard === undefined) {
      failAt(
        JOB,
        put,
        `the artifact is stored without testing \`${resultName}.count\`; a superseded run would leave bytes nobody takes back out (C-65)`,
      );
    }
  },
);

// ---------------------------------------------------------------------------
// (18) Format-dependent response headers come from the format table
// ---------------------------------------------------------------------------

check(
  "18",
  "download response headers come from the format table (C-33, C-58)",
  () => {
    const sourceFile = parseFile(DOWNLOAD_API);

    /** Whether `node` is `EXPORT_FORMAT_SPECS[...]<.property>`. */
    const fromSpecTable = (node, property) => {
      if (property !== null) {
        return (
          ts.isPropertyAccessExpression(node) &&
          node.name.text === property &&
          fromSpecTable(node.expression, null)
        );
      }
      return (
        ts.isElementAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "EXPORT_FORMAT_SPECS"
      );
    };

    const headerCalls = collect(
      sourceFile,
      (node) =>
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "setHeader" &&
        node.arguments.length >= 2 &&
        ts.isStringLiteral(node.arguments[0]),
    );
    const byName = new Map(
      headerCalls.map((node) => [node.arguments[0].text, node]),
    );

    const contentType = byName.get("Content-Type");
    if (contentType === undefined) {
      fail(DOWNLOAD_API, "no `Content-Type` header is set (C-33)");
    } else if (!fromSpecTable(contentType.arguments[1], "mimeType")) {
      failAt(
        DOWNLOAD_API,
        contentType.arguments[1],
        `\`Content-Type\` is set to \`${textOf(contentType.arguments[1])}\`; C-33 requires \`EXPORT_FORMAT_SPECS[...].mimeType\``,
      );
    }

    const disposition = byName.get("Content-Disposition");
    if (disposition === undefined) {
      fail(DOWNLOAD_API, "no `Content-Disposition` header is set (C-33)");
    } else {
      const extensions = collect(disposition.arguments[1], (node) =>
        fromSpecTable(node, "fileExtension"),
      );
      if (extensions.length === 0) {
        failAt(
          DOWNLOAD_API,
          disposition.arguments[1],
          `the filename in \`Content-Disposition\` is \`${textOf(disposition.arguments[1])}\`; C-33 requires its extension to be \`EXPORT_FORMAT_SPECS[...].fileExtension\``,
        );
      }
    }

    // `Cache-Control`'s value has nothing to do with the format, so the literal
    // ban below is written against MIME types and extensions only.
    forbidStringLiterals(
      DOWNLOAD_API,
      (text) => /^(video|audio|application|image)\/[\w.+-]+$/.test(text),
      "MIME literals belong to videoExportFormat.ts (C-33, C-58)",
    );
    forbidStringLiterals(
      DOWNLOAD_API,
      (text) => /^\.?(webm|mp4|mov|mkv|avi|gif)$/.test(text),
      "extension literals belong to videoExportFormat.ts (C-33, C-58)",
    );
  },
);

// ---------------------------------------------------------------------------

if (failures.length > 0) {
  console.error("G-WIRING (video export) failed:\n");
  for (const failure of failures) {
    console.error(`  ${failure}`);
  }
  console.error(`\n${failures.length} violation(s).`);
  process.exit(1);
}

console.log(
  "G-WIRING (video export): all 18 checks passed (19 assertions; (7) is 7a + 7b).",
);
