/**
 * Builds the only `findMany` arguments used to read a user's animations:
 * ownership filter plus newest-first ordering. Callers must not assemble these
 * arguments inline, otherwise the ownership constraint can silently drift.
 */
export function ownedAnimationsQueryArgs(userId: string) {
  return {
    where: { userId },
    orderBy: { createdAt: "desc" as const },
  };
}
