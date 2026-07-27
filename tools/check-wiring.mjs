#!/usr/bin/env node
/**
 * G-WIRING: assert that the production call sites actually use the
 * deterministic core and the canonical payment helpers that the unit suites
 * cover.
 *
 * Unit tests prove `ownedAnimationsQueryArgs` is correct; they say nothing
 * about whether the query calls it. Type checking proves the operation
 * compiles; it says nothing about whether the credit decrement was inlined.
 * This script covers exactly that link, and nothing else: a green run means
 * the call sites are wired to the canonical implementations, not that the
 * runtime behaviour (transaction atomicity, cross-user DB isolation) is
 * correct.
 *
 * Every check below carries its own file set. A check is applied to the files
 * listed for it and to no others -- widening a set would make several of these
 * checks permanently red against code the corresponding clause does not
 * govern.
 *
 * Usage: node tools/check-wiring.mjs   (exit code 0 = pass)
 */

import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const AI_OPERATIONS = "template/app/src/ai-animation/operations.ts";
const DEMO_OPERATIONS = "template/app/src/demo-ai-app/operations.ts";
const ACCOUNT_PAGE = "template/app/src/user/AccountPage.tsx";

// ---------------------------------------------------------------------------
// Source handling
// ---------------------------------------------------------------------------

const sourceCache = new Map();

/**
 * Returns the file with *comments* blanked out, so that a mention of a
 * forbidden construct in prose can neither fail a check nor satisfy one.
 * Offsets and line numbers are preserved.
 *
 * String contents are deliberately left intact: check (6) forbids the literal
 * `=== "length"`, which lives inside a string, and blanking it would make that
 * half of the check unfirable. Strings are still *tracked* during the scan so
 * that a `//` inside one (`"https://..."`) is not mistaken for a comment.
 */
function readCode(relativePath) {
  const cached = sourceCache.get(relativePath);
  if (cached !== undefined) {
    return cached;
  }
  const raw = readFileSync(join(REPO_ROOT, relativePath), "utf8");
  const code = maskComments(raw);
  sourceCache.set(relativePath, code);
  return code;
}

function maskComments(source) {
  const out = source.split("");
  let i = 0;
  const blank = (from, to) => {
    for (let k = from; k < to && k < out.length; k += 1) {
      if (out[k] !== "\n") {
        out[k] = " ";
      }
    }
  };
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      let end = source.indexOf("\n", i);
      end = end === -1 ? source.length : end;
      blank(i, end);
      i = end;
    } else if (ch === "/" && next === "*") {
      const end = source.indexOf("*/", i + 2);
      const stop = end === -1 ? source.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (ch === '"' || ch === "`") {
      // Skip over the literal without blanking it. `'` is not treated as a
      // delimiter: JSX text ("I'm a cool customer.") would otherwise open a
      // range that runs until the next unrelated apostrophe and hide real code.
      let k = i + 1;
      while (k < source.length) {
        if (source[k] === "\\") {
          k += 2;
          continue;
        }
        if (source[k] === ch) {
          break;
        }
        k += 1;
      }
      i = k + 1;
    } else {
      i += 1;
    }
  }
  return out.join("");
}

function lineOf(code, index) {
  return code.slice(0, index).split("\n").length;
}

/**
 * Given the index of an opening delimiter, returns the balanced inner text and
 * the index just past the closing delimiter.
 */
function readBalanced(code, openIndex) {
  const open = code[openIndex];
  const close = { "(": ")", "[": "]", "{": "}" }[open];
  let depth = 0;
  for (let i = openIndex; i < code.length; i += 1) {
    const ch = code[i];
    if (ch === open) {
      depth += 1;
    } else if (ch === close) {
      depth -= 1;
      if (depth === 0) {
        return { text: code.slice(openIndex + 1, i), end: i + 1 };
      }
    }
  }
  return null;
}

/** Splits an argument or element list on top-level commas. */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if ("([{<".includes(ch)) {
      depth += 1;
    } else if (")]}>".includes(ch)) {
      depth -= 1;
    } else if (ch === "," && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim()).filter((part) => part.length > 0);
}

/** Finds every call matching `pattern`, returning its argument text. */
function findCalls(code, pattern) {
  const found = [];
  for (const match of code.matchAll(pattern)) {
    const openIndex = code.indexOf("(", match.index + match[0].length - 1);
    const balanced = readBalanced(code, openIndex);
    if (balanced === null) {
      continue;
    }
    found.push({
      index: match.index,
      line: lineOf(code, match.index),
      args: balanced.text.trim().replace(/,$/, "").trim(),
      argList: splitTopLevel(balanced.text),
    });
  }
  return found;
}

/** Returns the initializer text of `const <name> = ...` (type annotations ok). */
function findConstInitializer(code, name) {
  const declaration = new RegExp(`\\bconst\\s+${name}\\b`).exec(code);
  if (declaration === null) {
    return null;
  }
  const assign = code.indexOf("=", declaration.index + declaration[0].length);
  if (assign === -1) {
    return null;
  }
  return code.slice(assign + 1).trim();
}

/** Extracts the body of `export const <name> ... => { ... }`. */
function findExportedArrowBody(code, name) {
  const declaration = new RegExp(`\\bexport\\s+const\\s+${name}\\b`).exec(code);
  if (declaration === null) {
    return null;
  }
  const arrow = code.indexOf("=>", declaration.index);
  if (arrow === -1) {
    return null;
  }
  const brace = code.indexOf("{", arrow);
  if (brace === -1) {
    return null;
  }
  const balanced = readBalanced(code, brace);
  return balanced === null ? null : balanced.text;
}

/**
 * True when `expression` is `<variable>.<property>` and `<variable>` was
 * initialized by a call to one of `builders`.
 */
function isBuilderOutputReference(code, expression, builders) {
  const member = /^([A-Za-z_$][\w$]*)\s*\.\s*[\w$]+$/.exec(expression.trim());
  if (member === null) {
    return false;
  }
  const initializer = findConstInitializer(code, member[1]);
  if (initializer === null) {
    return false;
  }
  return builders.some((builder) =>
    new RegExp(`^${builder}\\s*\\(`).test(initializer),
  );
}

function isBuilderCall(expression, builders) {
  return builders.some((builder) =>
    new RegExp(`^${builder}\\s*\\(`).test(expression.trim()),
  );
}

// ---------------------------------------------------------------------------
// Checks
// ---------------------------------------------------------------------------

/**
 * Each entry declares the exact files it inspects. `run` pushes a message for
 * every violation it finds; an empty result means the check passed.
 */
const CHECKS = [
  {
    id: 1,
    title: "HtmlAnimation.findMany is driven by ownedAnimationsQueryArgs",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      const calls = findCalls(code, /\.HtmlAnimation\s*\.\s*findMany\s*\(/g);
      if (calls.length === 0) {
        fail(`${file}: no HtmlAnimation.findMany call found`);
        return;
      }
      for (const call of calls) {
        if (!/^ownedAnimationsQueryArgs\s*\(/.test(call.args)) {
          fail(
            `${file}:${call.line}: findMany argument is \`${call.args}\`, ` +
              "expected the result of ownedAnimationsQueryArgs(...)",
          );
        }
      }
    },
  },
  {
    id: 2,
    title:
      "transaction elements are entity calls whose arguments come from animationPersistencePlan",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      const transactionCalls = findCalls(
        code,
        /prisma\s*\.\s*\$transaction\s*\(/g,
      );
      if (transactionCalls.length === 0) {
        fail(`${file}: no prisma.$transaction call found`);
        return;
      }
      for (const call of transactionCalls) {
        const elements = collectTransactionElements(code, call, fail, file);
        if (elements.length === 0) {
          fail(
            `${file}:${call.line}: could not resolve any transaction element`,
          );
          continue;
        }
        for (const element of elements) {
          const entityCall =
            /^context\s*\.\s*entities\s*\.\s*(HtmlAnimation\s*\.\s*create|User\s*\.\s*update)\s*\(/.exec(
              element.text,
            );
          if (entityCall === null) {
            fail(
              `${file}:${element.line}: transaction element is \`${element.text}\`, ` +
                "expected context.entities.HtmlAnimation.create(...) or context.entities.User.update(...)",
            );
            continue;
          }
          const open = element.text.indexOf("(", entityCall[0].length - 1);
          const balanced = readBalanced(element.text, open);
          const args = balanced === null ? "" : balanced.text.trim();
          if (
            !isBuilderOutputReference(code, args, ["animationPersistencePlan"])
          ) {
            fail(
              `${file}:${element.line}: entity call argument is \`${args}\`, ` +
                "expected a property of the animationPersistencePlan(...) result",
            );
          }
        }
      }
    },
  },
  {
    id: 3,
    title: "the action does not construct an OpenAI client",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      forbid(code, /new\s+OpenAI\s*\(/g, (line, text) =>
        fail(
          `${file}:${line}: \`${text}\` -- the OpenAI client belongs in animationLlm.ts`,
        ),
      );
    },
  },
  {
    id: 4,
    title: "no inlined credit-gating status comparison",
    files: [AI_OPERATIONS, DEMO_OPERATIONS, ACCOUNT_PAGE],
    run(file, code, fail) {
      forbid(
        code,
        /SubscriptionStatus\s*\.\s*(Active|CancelAtPeriodEnd)\b/g,
        (line, text) =>
          fail(
            `${file}:${line}: \`${text}\` -- credit gating must go through isUserSubscribed/decideCreditCharge`,
          ),
      );
    },
  },
  {
    id: 5,
    title: "generateHtmlAnimation validates its input with the zod schema",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      const body = findExportedArrowBody(code, "generateHtmlAnimation");
      if (body === null) {
        fail(`${file}: could not locate the generateHtmlAnimation body`);
        return;
      }
      if (
        !/ensureArgsSchemaOrThrowHttpError\s*\(\s*generateHtmlAnimationInputSchema\s*,/.test(
          body,
        )
      ) {
        fail(
          `${file}: generateHtmlAnimation does not call ` +
            "ensureArgsSchemaOrThrowHttpError(generateHtmlAnimationInputSchema, ...)",
        );
      }
    },
  },
  {
    id: 6,
    title: "truncation is decided by the shared predicate, not a literal",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      forbid(code, /===\s*["']length["']/g, (line, text) =>
        fail(
          `${file}:${line}: \`${text}\` -- use isTruncatedCompletion from ./htmlDocument`,
        ),
      );
      if (!/\bisTruncatedCompletion\s*\(/.test(code)) {
        fail(`${file}: isTruncatedCompletion is never called`);
      }
      if (
        !/import\s*\{[^}]*\bisTruncatedCompletion\b[^}]*\}\s*from\s*\S*htmlDocument/s.test(
          readFileSync(join(REPO_ROOT, file), "utf8"),
        )
      ) {
        fail(
          `${file}: isTruncatedCompletion is not imported from ./htmlDocument`,
        );
      }
    },
  },
  {
    id: 7,
    title: "persistence goes through context.entities, not the raw client",
    files: [AI_OPERATIONS],
    run(file, code, fail) {
      forbid(code, /\bprisma\s*\.\s*(htmlAnimation|user)\s*\./g, (line, text) =>
        fail(
          `${file}:${line}: \`${text}\` -- use context.entities so the wasp \`entities\` declaration stays meaningful`,
        ),
      );
    },
  },
  {
    id: 8,
    title: "credit decrements come from the canonical builder",
    files: [AI_OPERATIONS, DEMO_OPERATIONS],
    run(file, code, fail) {
      forbid(code, /credits\s*:\s*\{\s*decrement\s*:/g, (line, text) =>
        fail(
          `${file}:${line}: \`${text}\` -- the decrement literal belongs only in payment/credits.ts`,
        ),
      );
      const builders = [
        "creditDecrementUpdateArgs",
        "animationPersistencePlan",
      ];
      for (const call of findCalls(
        code,
        /context\s*\.\s*entities\s*\.\s*User\s*\.\s*update\s*\(/g,
      )) {
        if (
          !isBuilderCall(call.args, builders) &&
          !isBuilderOutputReference(code, call.args, builders)
        ) {
          fail(
            `${file}:${call.line}: User.update argument is \`${call.args}\`, ` +
              "expected creditDecrementUpdateArgs(...) or a property of the animationPersistencePlan(...) result",
          );
        }
      }
    },
  },
];

/** Resolves the elements of a `$transaction` argument, following a local array. */
function collectTransactionElements(code, call, fail, file) {
  const elements = [];
  const argument = call.args;
  if (argument.startsWith("[")) {
    const balanced = readBalanced(argument, 0);
    if (balanced !== null) {
      for (const text of splitTopLevel(balanced.text)) {
        elements.push({ text, line: call.line });
      }
    }
    return elements;
  }
  const variable = /^[A-Za-z_$][\w$]*$/.exec(argument);
  if (variable === null) {
    fail(
      `${file}:${call.line}: $transaction argument \`${argument}\` is neither an array literal nor a local variable`,
    );
    return elements;
  }
  const name = variable[0];
  const initializer = findConstInitializer(code, name);
  if (initializer !== null && initializer.startsWith("[")) {
    const balanced = readBalanced(initializer, 0);
    if (balanced !== null) {
      for (const text of splitTopLevel(balanced.text)) {
        elements.push({ text, line: call.line });
      }
    }
  }
  for (const push of findCalls(
    code,
    new RegExp(`\\b${name}\\s*\\.\\s*push\\s*\\(`, "g"),
  )) {
    for (const text of push.argList) {
      elements.push({ text, line: push.line });
    }
  }
  return elements;
}

function forbid(code, pattern, report) {
  for (const match of code.matchAll(pattern)) {
    report(lineOf(code, match.index), match[0].replace(/\s+/g, " "));
  }
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

let failures = 0;
for (const check of CHECKS) {
  const messages = [];
  const fail = (message) => messages.push(message);
  for (const file of check.files) {
    check.run(file, readCode(file), fail);
  }
  if (messages.length === 0) {
    process.stdout.write(`ok   (${check.id}) ${check.title}\n`);
  } else {
    failures += messages.length;
    process.stdout.write(`FAIL (${check.id}) ${check.title}\n`);
    for (const message of messages) {
      process.stdout.write(`       ${message}\n`);
    }
  }
}

if (failures > 0) {
  process.stdout.write(`\n${failures} wiring violation(s) found.\n`);
  process.exit(1);
}
process.stdout.write("\nAll wiring checks passed.\n");
