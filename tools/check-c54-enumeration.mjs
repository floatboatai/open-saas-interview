#!/usr/bin/env node
/**
 * G-C54: the C-54 enumeration against the directory as it actually is.
 *
 * C-54 claims to *exhaust* the deterministic core, the non-suite modules this
 * capability adds and its test scaffolding. An exhaustive clause is only worth
 * anything if something compares it to the disk: a module nobody names falls
 * outside every G-WIRING check's file set too, so a new file that no clause
 * mentions is invisible to the entire gate suite. That is the W-33 condition.
 *
 * Two rules follow from how this check has been got wrong before:
 *
 *   - the disk side is `readdir` with nothing removed. The round-2 version of
 *     this recheck built its disk side from a `video*` name prefix, so a module
 *     that did not happen to be called `video*` was invisible to the very check
 *     that exists to find unnamed modules. G-UNIT (c) now lists prefix-filtered
 *     subsets as invalid evidence for exactly this reason.
 *   - every bucket that *can* be derived from an authority is derived, never
 *     restated here. A hand-written copy of the clause would make the
 *     comparison circular: widen the copy and the mismatch disappears.
 *
 * Buckets:
 *   PRE_EXISTING  `git ls-tree` at the baseline SHA -- the prior capability's
 *                 files, out of C-54's scope (they are C-45's subject instead).
 *   C54_CORE      parsed out of the clause, up to its scope sentence.
 *   TEST_SUPPORT  parsed out of the clause's scope sentence, which exhausts it.
 *   TEST_SUITE    derived: `X.test.ts(x)` whose subject `X.ts(x)` is in one of
 *                 the buckets above. Not a suffix whitelist -- an orphan
 *                 `*.test.ts` with no subject module is a mismatch.
 *   NOT_CORE      the only hand-written bucket: production modules that cannot
 *                 be judged without a browser, ffmpeg or a Wasp runtime. Each
 *                 carries the reason. There is no clause enumerating these, so
 *                 there is nothing to derive them from.
 *
 * Usage: node tools/check-c54-enumeration.mjs   (exit code 0 = pass)
 */

import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const AI_DIR = "template/app/src/ai-animation";
const DOC = "docs/animation-video-export.md";
const BASELINE_SHA = "e6696759d0c8333b9ab5f3bf37457d2a39c8a291";

/**
 * Production modules this capability adds that are *not* deterministic core.
 * A new file has to be argued into one of the buckets; landing in none of them
 * is the defect this gate exists to report.
 */
const NOT_CORE = new Map([
  ["videoRender.ts", "imports playwright, needs a real browser (C-22, C-28)"],
  ["videoTranscode.ts", "spawns the ffmpeg binary (C-59, C-60)"],
  ["videoExportJob.ts", "runs inside a Wasp job context (C-10, C-15)"],
  ["videoDownloadApi.ts", "a Wasp api handler over req/res (C-17, C-32)"],
  ["videoDownloadRequest.ts", "goes through wasp/client/api (C-34)"],
]);

/**
 * What C-54 forbids the deterministic core to depend on. The prohibition is
 * the whole reason the core can be judged with no credentials, no browser and
 * no ffmpeg, so it is checked here rather than left to a reader.
 */
const FORBIDDEN_SPECIFIER =
  /^(wasp\/|playwright$|@ffmpeg-installer\/|node:(fs|net|http|https|dns|child_process|dgram|tls)|fs$|fs\/promises$|child_process$)/;

let failures = 0;

function note(line) {
  process.stdout.write(`${line}\n`);
}

function bad(message) {
  note(`MISMATCH  ${message}`);
  failures += 1;
}

function ok(name, detail) {
  note(`  ok   ${name.padEnd(28)} ${detail}`);
}

function read(relativePath) {
  return readFileSync(join(REPO_ROOT, relativePath), "utf8");
}

// ---------------------------------------------------------------------------
// Module specifiers, via the AST
// ---------------------------------------------------------------------------

/**
 * Every module specifier `relativePath` depends on.
 *
 * Deliberately not a line-oriented regular expression. The line-oriented form
 * this replaces (`^import[^"]*"([^"]+)"`) was blind to two shapes that mean
 * exactly the same thing to the module loader: an import split across lines,
 * and a re-export. Both are ordinary formatting choices -- Prettier itself
 * produces the multi-line form once the named bindings get long enough -- so
 * the blind spot was one `npm run prettier:format` away from swallowing a real
 * violation.
 *
 * Covered: `import ... from "x"`, bare `import "x"`, `export ... from "x"`,
 * `import x = require("x")`, and dynamic `import("x")`.
 */
function moduleSpecifiers(relativePath) {
  const sourceFile = ts.createSourceFile(
    relativePath,
    read(relativePath),
    ts.ScriptTarget.Latest,
    true,
    relativePath.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const specifiers = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

// ---------------------------------------------------------------------------
// The buckets
// ---------------------------------------------------------------------------

const doc = read(DOC);

const clause = doc.split("\n").find((line) => line.startsWith("- **C-54**"));
if (clause === undefined) {
  note("MISMATCH  C-54 is not in the document; nothing to compare against");
  process.exit(1);
}

// Dots are allowed inside the stem: the scope sentence exhausts the test
// scaffolding as `testCovering.ts` and `pairwise.test.ts`, and a pattern that
// stopped at the first dot would silently drop the second one -- which then
// lands in no bucket and reads as a zero-registration defect that is really
// just a parser too narrow for the clause it parses.
const backtickedFiles = (text) =>
  [...text.matchAll(/`([A-Za-z][A-Za-z0-9.]*\.tsx?)`/g)].map(
    (match) => match[1],
  );

// The clause is two parts: the core enumeration, then a scope sentence that
// starts at 本枚举的作用域 and exhausts the test scaffolding. Splitting there
// keeps each bucket sourced from the sentence that actually claims to exhaust
// it -- the alternative (one list per bucket, typed here) is the second
// authority B-32 warns about.
const SCOPE_MARKER = "本枚举的作用域";
const scopeIndex = clause.indexOf(SCOPE_MARKER);
if (scopeIndex < 0) {
  note(
    `MISMATCH  C-54 has no ${SCOPE_MARKER} sentence to parse the scope from`,
  );
  process.exit(1);
}

const C54_CORE = [
  ...new Set(backtickedFiles(clause.slice(0, clause.indexOf("。这些模块")))),
].sort();
const TEST_SUPPORT = [
  ...new Set(backtickedFiles(clause.slice(scopeIndex))),
].sort();

const onDisk = readdirSync(join(REPO_ROOT, AI_DIR)).sort();

const preExisting = execFileSync(
  "git",
  ["ls-tree", "-r", "--name-only", BASELINE_SHA, "--", AI_DIR],
  { cwd: REPO_ROOT, encoding: "utf8" },
)
  .split("\n")
  .filter(Boolean)
  .map((path) => path.slice(`${AI_DIR}/`.length))
  .sort();

// Derived, not enumerated: a suite is a suite because its subject exists.
const subjects = [...C54_CORE, ...NOT_CORE.keys()];
const TEST_SUITE = subjects
  .flatMap((subject) => {
    const stem = subject.replace(/\.tsx?$/, "");
    return [`${stem}.test.ts`, `${stem}.test.tsx`];
  })
  .filter((candidate) => onDisk.includes(candidate))
  .sort();

const BUCKETS = [
  ["pre-existing (git)", preExisting],
  ["C-54 core (clause)", C54_CORE],
  ["named non-core", [...NOT_CORE.keys()].sort()],
  ["derived test suites", TEST_SUITE],
  ["test support (clause)", TEST_SUPPORT],
];

note("=== inputs ========================================================");
note(`  on disk                 ${onDisk.length} entries`);
for (const [label, members] of BUCKETS) {
  note(`  ${label.padEnd(23)} ${members.length}`);
}
note("");
note(`  C-54 core, as parsed from ${DOC}:`);
for (const module of C54_CORE) {
  note(`    ${module}`);
}
note("");
note(`  test support, as parsed from the ${SCOPE_MARKER} sentence:`);
for (const module of TEST_SUPPORT) {
  note(`    ${module}`);
}
note("");
note("  named non-core, with reasons:");
for (const [module, reason] of NOT_CORE) {
  note(`    ${module}  →  ${reason}`);
}
note("");

// ---------------------------------------------------------------------------
// (a) the buckets tile the directory exactly
// ---------------------------------------------------------------------------

note("=== (a) every entry on disk is in exactly one bucket ==============");
const accounted = new Set(BUCKETS.flatMap(([, members]) => members));
const unaccounted = onDisk.filter((entry) => !accounted.has(entry));
const phantom = [...accounted]
  .filter((entry) => !onDisk.includes(entry))
  .sort();
if (unaccounted.length === 0 && phantom.length === 0) {
  note(`  equal, all ${onDisk.length} entries accounted for`);
}
// One line per offending entry, naming it. A single summary with the
// difference buried in a diff reads fine to a human and is useless to the
// discrimination proof, which has to check that an injection went red at the
// right check rather than merely that something went red.
for (const entry of unaccounted) {
  bad(
    `${entry} is on disk but in no bucket (zero-registration, the W-33 condition)`,
  );
}
for (const entry of phantom) {
  bad(`${entry} is claimed by a bucket but is not on disk`);
}
note("");

// ---------------------------------------------------------------------------
// (b) the buckets do not overlap
// ---------------------------------------------------------------------------

note("=== (b) the buckets do not overlap ================================");
const seen = new Map();
const overlaps = [];
for (const [label, members] of BUCKETS) {
  for (const member of members) {
    if (seen.has(member)) {
      overlaps.push(`${member} (${seen.get(member)} and ${label})`);
    } else {
      seen.set(member, label);
    }
  }
}
if (overlaps.length === 0) {
  note("  disjoint");
} else {
  bad(`claimed by more than one bucket: ${overlaps.join(", ")}`);
}
note("");

// ---------------------------------------------------------------------------
// (c) every core module is G-UNIT's subject
// ---------------------------------------------------------------------------

note("=== (c) every enumerated core module carries a test file ==========");
for (const module of C54_CORE) {
  const suite = `${module.replace(/\.ts$/, "")}.test.ts`;
  if (onDisk.includes(suite)) {
    ok(module, suite);
  } else {
    bad(`${module} has no ${suite} (C-54 modules are G-UNIT's subject)`);
  }
}
note("");

// ---------------------------------------------------------------------------
// (d) the core stays judgeable without credentials
// ---------------------------------------------------------------------------

note("=== (d) no enumerated core module imports a forbidden dependency ==");
for (const module of C54_CORE) {
  const offenders = moduleSpecifiers(`${AI_DIR}/${module}`).filter(
    (specifier) => FORBIDDEN_SPECIFIER.test(specifier),
  );
  if (offenders.length === 0) {
    ok(module, "clean");
  } else {
    bad(`${module} imports ${offenders.join(" ")}`);
  }
}
note("");

// ---------------------------------------------------------------------------
// (e) renderMutex.ts has no imports at all
// ---------------------------------------------------------------------------

note("=== (e) renderMutex.ts has no import of any kind =================");
// C-54 singles this module out: G-RENDER (7) loads it directly, so any
// specifier at all -- relative ones included -- breaks that load path.
const mutexSpecifiers = moduleSpecifiers(`${AI_DIR}/renderMutex.ts`);
if (mutexSpecifiers.length === 0) {
  ok("renderMutex.ts", "no module specifiers");
} else {
  bad(
    `renderMutex.ts imports ${mutexSpecifiers.join(" ")}; C-54 forbids any import`,
  );
}
note("");

// ---------------------------------------------------------------------------
// (f) the artifact store's clock is a parameter
// ---------------------------------------------------------------------------

note("=== (f) videoArtifactStore.ts takes its clock as an argument ======");
// What C-54 forbids is *reading* the clock: `Date.now()` or an argless
// `new Date()`. `new Date(now.getTime() + ...)` is the compliant pattern -- the
// instant arrives as a parameter and the module only does arithmetic on it --
// so a pattern matching every `new Date(` would condemn the fix along with the
// defect.
const storeText = read(`${AI_DIR}/videoArtifactStore.ts`);
const clockReads = storeText
  .split("\n")
  .map((line, index) => [index + 1, line])
  .filter(([, line]) => /Date\.now\(\)|new Date\(\s*\)/.test(line));
if (clockReads.length === 0) {
  note("  ok, no direct clock read; the clock arrives as a parameter:");
  for (const [number, line] of storeText
    .split("\n")
    .map((line, index) => [index + 1, line])
    .filter(([, line]) => /now: Date/.test(line))) {
    note(`          ${number}:${line.trim()}`);
  }
} else {
  bad("videoArtifactStore.ts reads the clock directly (C-54 forbids it)");
  for (const [number, line] of clockReads) {
    note(`          ${number}:${line.trim()}`);
  }
}
note("");

// ---------------------------------------------------------------------------
// (g) every named module is registered in the document
// ---------------------------------------------------------------------------

note("=== (g) every non-suite module this capability adds is in §5 ======");
// Bucketing a file in *this script* is not registration: the file also has to
// be findable in the document, which is where a reader looks.
//
// C-54 asks for 有且仅有一行登记, so this counts rows whose *key column* is the
// module, not occurrences anywhere in the section. Substring presence is not
// registration -- `testCovering.ts` is named inside the `pairwise.test.ts`
// row's description, so a search over the section text stays green even after
// the module's own row is deleted.
const sectionFive = doc.slice(
  doc.indexOf("## 5. 术语与键名表"),
  doc.indexOf("## 6."),
);
for (const module of [
  ...C54_CORE,
  ...NOT_CORE.keys(),
  ...TEST_SUPPORT,
].sort()) {
  const rows = sectionFive
    .split("\n")
    .filter((line) => line.startsWith(`| \`${module}\` |`)).length;
  if (rows === 1) {
    ok(module, "has a §5 row");
  } else if (rows === 0) {
    bad(
      `${module} is bucketed here but has no row in §5 术语与键名表 (zero-registration, the W-33 condition)`,
    );
  } else {
    bad(
      `${module} has ${rows} rows in §5 术语与键名表; C-54 asks for 有且仅有一行`,
    );
  }
}
note("");

if (failures === 0) {
  note("C-54, the named buckets and the directory agree item for item.");
} else {
  note(`C-54 and the code DISAGREE; ${failures} MISMATCH line(s) above.`);
}
process.exit(failures === 0 ? 0 : 1);
