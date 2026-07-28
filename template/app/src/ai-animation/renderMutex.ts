/**
 * A one-slot, in-process mutex for rendering (C-20).
 *
 * Chromium plus ffmpeg is the heaviest thing this server does, so at most one
 * export may be doing it at a time in a given Node process. Waiters are served
 * first-come-first-served, and the slot is released whether the critical
 * section returns or throws — a failed render must not wedge every later one.
 *
 * The file deliberately contains no `import` of any kind: it is loaded
 * directly by `tools/check-render.mjs` under Node's native type stripping,
 * which cannot resolve extension-less relative specifiers (C-54, C-28).
 */

/**
 * Resolves once the currently queued work has finished. Never rejects — a
 * failing critical section propagates to *its own* caller, not to the next
 * one in line.
 */
let tail: Promise<void> = Promise.resolve();

export function runExclusive<T>(fn: () => T | Promise<T>): Promise<T> {
  const previous = tail;
  let release!: () => void;
  tail = new Promise<void>((resolve) => {
    release = resolve;
  });

  return previous.then(async () => {
    try {
      return await fn();
    } finally {
      release();
    }
  });
}
