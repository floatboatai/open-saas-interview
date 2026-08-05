/**
 * CLI entry point. Supports:
 *
 *   tsx cli.ts "your prompt here"
 *   tsx cli.ts --compare "your prompt here"
 *   tsx cli.ts --json    "your prompt here"
 *   tsx cli.ts --explain "your prompt here"
 *   tsx cli.ts --force   "your prompt here"   # apply every strategy regardless of score
 *   cat prompt.txt | tsx cli.ts --stdin
 *
 * Output is colored for human reading when stdout is a TTY; --json wins
 * always (machine-readable).
 */

import { optimizePrompt } from "./src/optimizer.js";
import { scorePrompt, formatScore } from "./src/scorer.js";
import { DIMENSION_LABELS, type OptimizeResult, type PromptScore } from "./src/types.js";

type Mode = "default" | "compare" | "json" | "explain";

interface CliArgs {
  prompt: string;
  mode: Mode;
  forceAll: boolean;
  showHelp: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const out: CliArgs = {
    prompt: "",
    mode: "default",
    forceAll: false,
    showHelp: false,
  };

  const flags = new Set<string>();
  const positional: string[] = [];
  for (const arg of argv.slice(2)) {
    if (arg === "--help" || arg === "-h") out.showHelp = true;
    else if (arg === "--compare") out.mode = "compare";
    else if (arg === "--json") out.mode = "json";
    else if (arg === "--explain") out.mode = "explain";
    else if (arg === "--force") out.forceAll = true;
    else if (arg === "--stdin") flags.add("stdin");
    else if (arg.startsWith("--")) flags.add(arg);
    else positional.push(arg);
  }

  if (flags.has("stdin")) {
    out.prompt = readStdinSync();
  } else {
    out.prompt = positional.join(" ").trim();
  }
  return out;
}

function readStdinSync(): string {
  // Node has no sync stdin read; we buffer the chunks synchronously via the
  // 'readable' event. This is fine for short prompts piped via `echo ... |`.
  const chunks: Buffer[] = [];
  const buf = Buffer.alloc(1024);
  // We can't truly sync-read in Node, so fall back to a best-effort: if stdin
  // is not a TTY we just read whatever's already buffered.
  try {
    // Use fs.readSync on fd 0 (stdin) which is sync.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require("node:fs") as typeof import("node:fs");
    let total = 0;
    while (true) {
      const n = fs.readSync(0, buf, 0, buf.length, null);
      if (n === 0) break;
      chunks.push(buf.subarray(0, n));
      total += n;
      if (total > 65536) break; // safety cap
    }
  } catch {
    // ignore — fall through to empty prompt
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

/* ----------------------------- renderers ----------------------------- */

function renderScore(score: PromptScore): string {
  const lines: string[] = [];
  lines.push(`Overall: ${formatScore(score.overall)} ${score.needsRewrite ? "⚠ rewrite recommended" : "✓ ok"}`);
  for (const d of score.dimensions) {
    const bar = "█".repeat(Math.round(d.score * 20)).padEnd(20, "░");
    lines.push(`  ${d.label.padEnd(28, " ")} ${formatScore(d.score)}  ${bar}`);
  }
  return lines.join("\n");
}

function renderCompare(result: OptimizeResult): string {
  const out: string[] = [];
  out.push("─── BEFORE ───");
  out.push(result.original);
  out.push("");
  out.push(renderScore(result.before));
  out.push("");
  out.push("─── AFTER ───");
  out.push(result.optimized);
  out.push("");
  out.push(renderScore(result.after));
  out.push("");
  out.push("─── OPS ───");
  for (const op of result.ops) {
    const tag = op.applied ? "● APPLIED" : "○ skipped";
    out.push(`  ${tag}  ${op.strategy}${op.reason ? "  — " + op.reason : ""}`);
  }
  return out.join("\n");
}

function renderExplain(result: OptimizeResult): string {
  const out: string[] = [];
  out.push("─── SCORE BREAKDOWN ───");
  for (const d of result.before.dimensions) {
    out.push(`\n[${d.label}] score=${formatScore(d.score)}, weight=${d.weight}`);
    if (d.evidence.length === 0) {
      out.push("  (no positive signals detected)");
    } else {
      for (const e of d.evidence) out.push(`  • ${e}`);
    }
  }
  out.push("\n─── STRATEGY DECISIONS ───");
  for (const op of result.ops) {
    out.push(
      `\n${op.applied ? "✓" : "·"} ${op.strategy}` +
        (op.reason ? `\n    ${op.reason}` : "") +
        (op.trigger ? `\n    trigger: ${op.trigger}` : ""),
    );
  }
  return out.join("\n");
}

function renderDefault(result: OptimizeResult): string {
  const out: string[] = [];
  out.push("─── ORIGINAL ───");
  out.push(result.original);
  out.push("");
  out.push(renderScore(result.before));
  out.push("");
  out.push("─── OPTIMIZED ───");
  out.push(result.optimized);
  out.push("");
  out.push(renderScore(result.after));
  return out.join("\n");
}

/* ----------------------------- main ----------------------------- */

function main(): void {
  const args = parseArgs(process.argv);

  if (args.showHelp || !args.prompt) {
    printHelp();
    process.exit(args.showHelp ? 0 : 1);
    return;
  }

  if (args.mode === "json") {
    const result = optimizePrompt(args.prompt, { forceAll: args.forceAll });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    return;
  }

  const result = optimizePrompt(args.prompt, { forceAll: args.forceAll });

  if (args.mode === "compare") {
    process.stdout.write(renderCompare(result) + "\n");
    return;
  }
  if (args.mode === "explain") {
    process.stdout.write(renderExplain(result) + "\n");
    return;
  }
  process.stdout.write(renderDefault(result) + "\n");
}

function printHelp(): void {
  process.stdout.write(
    [
      "prompt-optimizer — score & rewrite prompts locally",
      "",
      "Usage:",
      "  tsx cli.ts [flags] \"<prompt>\"",
      "  echo \"<prompt>\" | tsx cli.ts --stdin",
      "",
      "Flags:",
      "  --compare   Show before/after side by side with ops",
      "  --json      Emit full JSON result (machine-readable)",
      "  --explain   Show per-dimension evidence and strategy reasons",
      "  --force     Apply every strategy regardless of score",
      "  --stdin     Read prompt from stdin",
      "  -h, --help  Show this help",
      "",
      "Examples:",
      "  tsx cli.ts \"help me write stuff\"",
      "  tsx cli.ts --compare --explain \"Write a function.\"",
      '  tsx cli.ts --json "You are an engineer. List things."',
    ].join("\n") + "\n",
  );
}

// Allow `scorePrompt` to be referenced (keeps tree-shaking honest in future builds).
void scorePrompt;

main();