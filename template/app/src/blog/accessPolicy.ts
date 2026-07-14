export type AdminAccessContext = { user?: { isAdmin: boolean } | null };

export function getAdminAccessError(
  context: AdminAccessContext,
): 401 | 403 | null {
  if (!context.user) return 401;
  if (!context.user.isAdmin) return 403;
  return null;
}
