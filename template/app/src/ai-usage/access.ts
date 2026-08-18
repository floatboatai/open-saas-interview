export function requireUser<T extends { id: string; isAdmin: boolean }>(
  user: T | undefined,
) {
  if (!user) {
    return {
      ok: false as const,
      status: 401,
      message: "请先登录后再使用 AI 功能。",
    };
  }
  return { ok: true as const, user };
}

export function requireAdmin<T extends { id: string; isAdmin: boolean }>(
  user: T | undefined,
) {
  const authenticated = requireUser(user);
  if (!authenticated.ok) return authenticated;
  if (!authenticated.user.isAdmin) {
    return {
      ok: false as const,
      status: 403,
      message: "只有管理员可以执行此操作。",
    };
  }
  return authenticated;
}

export function callLogWhere(user: { id: string; isAdmin: boolean }) {
  return user.isAdmin ? {} : { userId: user.id };
}
