import { type CmsAuthorProfile } from "wasp/entities";
import { HttpError, prisma } from "wasp/server";
import {
  type CreateCmsAuthor,
  type GetCmsAuthorList,
  type GetCurrentCmsAuthor,
  type RecordCmsLoginLog,
  type ResetCmsAuthorPassword,
  type SelfUpdateCmsPassword,
  type UpdateCmsAuthor,
} from "wasp/server/operations";
import * as z from "zod";
import { ensureArgsSchemaOrThrowHttpError } from "../../server/validation";
import { recordCmsOperationLog } from "../service/auditLog";
import { requireCmsAdmin, requireCmsAuthor } from "../service/authz";
import {
  createCmsAuthorUser,
  setCmsAuthorPassword,
  verifyCmsAuthorPassword,
} from "../service/password";

const PASSWORD_MIN_LENGTH = 8;
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,32}$/;

//#region Current user / login audit
export const getCurrentCmsAuthor: GetCurrentCmsAuthor<
  void,
  CmsAuthorProfile | null
> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(401, "Login required.");
  }
  return context.entities.CmsAuthorProfile.findUnique({
    where: { userId: context.user.id },
  });
};

/**
 * The credential check itself is 100% Wasp's built-in email/password login
 * (called directly from the client, see src/cms/pages/LoginPage.tsx) — this
 * action only records the audit log entry once that login has already
 * succeeded and a session exists.
 */
export const recordCmsLoginLog: RecordCmsLoginLog<void, void> = async (
  _args,
  context,
) => {
  if (!context.user) {
    throw new HttpError(401, "Login required.");
  }
  const profile = await context.entities.CmsAuthorProfile.findUnique({
    where: { userId: context.user.id },
  });
  if (!profile) {
    // Not a CMS account (e.g. a regular customer signed in) — nothing to log here.
    return;
  }
  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "login",
    operateDesc: `${profile.nickName} 登录 CMS 后台`,
  });
};
//#endregion

//#region Self-service password change
const selfUpdatePasswordInputSchema = z.object({
  oldPassword: z.string().nonempty("请输入原密码"),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH, `新密码至少 ${PASSWORD_MIN_LENGTH} 位`),
});

type SelfUpdatePasswordInput = z.infer<typeof selfUpdatePasswordInputSchema>;

export const selfUpdateCmsPassword: SelfUpdateCmsPassword<
  SelfUpdatePasswordInput,
  void
> = async (rawArgs, context) => {
  const profile = await requireCmsAuthor(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    selfUpdatePasswordInputSchema,
    rawArgs,
  );

  const email = context.user?.email;
  if (!email) {
    throw new HttpError(400, "Account has no email on file.");
  }

  const isOldPasswordValid = await verifyCmsAuthorPassword(email, args.oldPassword);
  if (!isOldPasswordValid) {
    throw new HttpError(400, "旧密码不正确");
  }

  await setCmsAuthorPassword(email, args.newPassword);

  await recordCmsOperationLog(context, {
    operatorId: profile.id,
    operateType: "update_pwd",
    operateDesc: `${profile.nickName} 修改了自己的登录密码`,
  });
};
//#endregion

//#region Admin: author account management
const createCmsAuthorInputSchema = z.object({
  email: z.string().email("请输入合法邮箱"),
  username: z
    .string()
    .regex(USERNAME_PATTERN, "账号长度 4-32 位，仅允许字母、数字、下划线"),
  nickName: z.string().nonempty("请输入展示昵称"),
  initialPassword: z.string().min(PASSWORD_MIN_LENGTH, `初始密码至少 ${PASSWORD_MIN_LENGTH} 位`),
  role: z.enum(["editor", "admin"]),
});

type CreateCmsAuthorInput = z.infer<typeof createCmsAuthorInputSchema>;

export const createCmsAuthor: CreateCmsAuthor<
  CreateCmsAuthorInput,
  CmsAuthorProfile
> = async (rawArgs, context) => {
  const operator = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(createCmsAuthorInputSchema, rawArgs);

  const [existingEmail, existingUsername] = await Promise.all([
    prisma.user.findUnique({ where: { email: args.email } }),
    prisma.user.findUnique({ where: { username: args.username } }),
  ]);
  if (existingEmail) {
    throw new HttpError(400, "该邮箱已被注册");
  }
  if (existingUsername) {
    throw new HttpError(400, "该账号名已被使用");
  }

  const user = await createCmsAuthorUser({
    email: args.email,
    username: args.username,
    password: args.initialPassword,
    isAdmin: false,
  });

  const profile = await context.entities.CmsAuthorProfile.create({
    data: {
      userId: user.id,
      nickName: args.nickName,
      role: args.role,
      status: "normal",
    },
  });

  await recordCmsOperationLog(context, {
    operatorId: operator.id,
    operateType: "create_author",
    targetId: profile.id,
    operateDesc: `创建 CMS 账号「${args.nickName}」（角色：${args.role}）`,
  });

  return profile;
};

const getCmsAuthorListInputSchema = z.object({
  pageNum: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(100).default(10),
});

type GetCmsAuthorListInput = z.infer<typeof getCmsAuthorListInputSchema>;

export type CmsAuthorProfileWithUser = CmsAuthorProfile & {
  user: { email: string | null; username: string | null };
};

export const getCmsAuthorList: GetCmsAuthorList<
  GetCmsAuthorListInput,
  { pageNum: number; pageSize: number; total: number; list: CmsAuthorProfileWithUser[] }
> = async (rawArgs, context) => {
  await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(getCmsAuthorListInputSchema, rawArgs);

  const [list, total] = await Promise.all([
    context.entities.CmsAuthorProfile.findMany({
      include: { user: { select: { email: true, username: true } } },
      orderBy: { createdAt: "desc" },
      skip: (args.pageNum - 1) * args.pageSize,
      take: args.pageSize,
    }),
    context.entities.CmsAuthorProfile.count(),
  ]);

  return { pageNum: args.pageNum, pageSize: args.pageSize, total, list };
};

const updateCmsAuthorInputSchema = z.object({
  id: z.string().nonempty(),
  nickName: z.string().nonempty().optional(),
  bio: z.string().optional(),
  avatarUrl: z.string().nullable().optional(),
  role: z.enum(["editor", "admin"]).optional(),
  status: z.enum(["normal", "disabled"]).optional(),
});

type UpdateCmsAuthorInput = z.infer<typeof updateCmsAuthorInputSchema>;

export const updateCmsAuthor: UpdateCmsAuthor<
  UpdateCmsAuthorInput,
  CmsAuthorProfile
> = async (rawArgs, context) => {
  const operator = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(updateCmsAuthorInputSchema, rawArgs);

  const existing = await context.entities.CmsAuthorProfile.findUnique({
    where: { id: args.id },
  });
  if (!existing) {
    throw new HttpError(404, "Author not found.");
  }

  const updated = await context.entities.CmsAuthorProfile.update({
    where: { id: args.id },
    data: {
      nickName: args.nickName,
      bio: args.bio,
      avatarUrl: args.avatarUrl,
      role: args.role,
      status: args.status,
    },
  });

  await recordCmsOperationLog(context, {
    operatorId: operator.id,
    operateType: "update_author",
    targetId: updated.id,
    operateDesc: `更新账号「${updated.nickName}」信息`,
    diffSnapshot: {
      old: { nickName: existing.nickName, role: existing.role, status: existing.status },
      new: { nickName: updated.nickName, role: updated.role, status: updated.status },
    },
  });

  return updated;
};

const resetCmsAuthorPasswordInputSchema = z.object({
  id: z.string().nonempty(),
  newPassword: z.string().min(PASSWORD_MIN_LENGTH, `新密码至少 ${PASSWORD_MIN_LENGTH} 位`),
});

type ResetCmsAuthorPasswordInput = z.infer<typeof resetCmsAuthorPasswordInputSchema>;

export const resetCmsAuthorPassword: ResetCmsAuthorPassword<
  ResetCmsAuthorPasswordInput,
  void
> = async (rawArgs, context) => {
  const operator = await requireCmsAdmin(context);
  const args = ensureArgsSchemaOrThrowHttpError(
    resetCmsAuthorPasswordInputSchema,
    rawArgs,
  );

  const target = await context.entities.CmsAuthorProfile.findUnique({
    where: { id: args.id },
    include: { user: { select: { email: true } } },
  });
  if (!target || !target.user.email) {
    throw new HttpError(404, "Author not found.");
  }

  await setCmsAuthorPassword(target.user.email, args.newPassword);

  await recordCmsOperationLog(context, {
    operatorId: operator.id,
    operateType: "reset_pwd",
    targetId: target.id,
    operateDesc: `管理员为账号「${target.nickName}」重置了登录密码`,
  });
};
//#endregion
