import { HttpError } from "wasp/server";
import type { GetAiCreditStatus } from "wasp/server/operations";
import { getAiCreditStatusForUser } from "./aiCostGuard";

export const getAiCreditStatus: GetAiCreditStatus<void, Awaited<
  ReturnType<typeof getAiCreditStatusForUser>
>> = async (_args, context) => {
  if (!context.user) {
    throw new HttpError(
      401,
      "Only authenticated users are allowed to perform this operation",
    );
  }

  return getAiCreditStatusForUser(context.user);
};
