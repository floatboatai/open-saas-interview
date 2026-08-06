import { HttpError } from "wasp/server";
import {
  ControlledUserDeletionError,
  createControlledUserDeletionHandler,
} from "./controlledUserDeletion";
import { getAiControlRepository } from "./runtime";

const handleControlledUserDeletion = createControlledUserDeletionHandler(
  getAiControlRepository(),
);

export const deleteUserControlled = async (
  rawArgs: unknown,
  context: { user?: { id: string; isAdmin: boolean } | null },
) => {
  try {
    return await handleControlledUserDeletion(rawArgs, context);
  } catch (error) {
    if (error instanceof ControlledUserDeletionError) {
      throw new HttpError(error.statusCode, error.code, error.data);
    }
    throw error;
  }
};
