import { describe, expect, it } from "vitest";
import { callLogWhere, requireAdmin, requireUser } from "./access";

const user = { id: "user-1", isAdmin: false };
const admin = { id: "admin-1", isAdmin: true };

describe("requireUser", () => {
  it("未登录返回 401", () => {
    expect(requireUser(undefined)).toMatchObject({ ok: false, status: 401 });
  });

  it("已登录返回用户", () => {
    expect(requireUser(user)).toEqual({ ok: true, user });
  });
});

describe("requireAdmin", () => {
  it("普通用户返回 403", () => {
    expect(requireAdmin(user)).toMatchObject({ ok: false, status: 403 });
  });

  it("管理员通过", () => {
    expect(requireAdmin(admin)).toEqual({ ok: true, user: admin });
  });
});

describe("callLogWhere", () => {
  it("普通用户只能看自己的日志", () => {
    expect(callLogWhere(user)).toEqual({ userId: "user-1" });
  });

  it("管理员可看全部日志", () => {
    expect(callLogWhere(admin)).toEqual({});
  });
});
