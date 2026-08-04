import { useEffect, useRef } from "react";

export interface DraftSnapshot<T> {
  savedAt: number;
  data: T;
}

const AUTOSAVE_INTERVAL_MS = 30_000;

function storageKey(postId: string): string {
  return `cms-post-draft-${postId}`;
}

/**
 * Bonus feature (doc 5.2): every 30s, snapshot the in-progress edit form to
 * localStorage so a crash/accidental-close doesn't lose unsaved work. Purely
 * client-side — the server is never involved and never sees unsaved drafts.
 */
export function useDraftAutosave<T>(postId: string, getSnapshot: () => T): void {
  const getSnapshotRef = useRef(getSnapshot);
  getSnapshotRef.current = getSnapshot;

  useEffect(() => {
    const interval = setInterval(() => {
      const snapshot: DraftSnapshot<T> = {
        savedAt: Date.now(),
        data: getSnapshotRef.current(),
      };
      try {
        localStorage.setItem(storageKey(postId), JSON.stringify(snapshot));
      } catch {
        // Autosave is best-effort; the explicit "save draft" button is the
        // real persistence path, so a quota/private-mode failure here is
        // non-fatal and silently ignored.
      }
    }, AUTOSAVE_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [postId]);
}

export function readDraftSnapshot<T>(postId: string): DraftSnapshot<T> | null {
  try {
    const raw = localStorage.getItem(storageKey(postId));
    return raw ? (JSON.parse(raw) as DraftSnapshot<T>) : null;
  } catch {
    return null;
  }
}

export function clearDraftSnapshot(postId: string): void {
  try {
    localStorage.removeItem(storageKey(postId));
  } catch {
    // ignore
  }
}
