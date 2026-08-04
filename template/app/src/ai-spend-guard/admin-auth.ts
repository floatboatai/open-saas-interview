export type AdminContext = {
  user?: { id: string; isAdmin: boolean } | null;
};

export type AdminAuthorizationFailure = {
  statusCode: 401 | 403;
  message: string;
  code: "AI_ADMIN_AUTH_REQUIRED" | "AI_ADMIN_FORBIDDEN";
};

export function getAdminAuthorizationFailure(
  context: AdminContext,
): AdminAuthorizationFailure | null {
  if (!context.user) {
    return {
      statusCode: 401,
      message: "Authentication required",
      code: "AI_ADMIN_AUTH_REQUIRED",
    };
  }
  if (!context.user.isAdmin) {
    return {
      statusCode: 403,
      message: "Administrator access required",
      code: "AI_ADMIN_FORBIDDEN",
    };
  }
  return null;
}
