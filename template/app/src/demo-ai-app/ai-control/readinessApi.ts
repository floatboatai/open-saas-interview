import type { Request, Response } from "express";
import { env } from "wasp/server";
import { buildAiReadiness } from "./config";
import { resolveAiDeploymentReadiness } from "./readiness";
import { getAiControlRepository, getAiRuntimeConfig } from "./runtime";

export const aiReadiness = async (
  _req: Request,
  res: Response,
  _context: unknown,
) => {
  void _context;
  const repository = getAiControlRepository();
  const readiness = await resolveAiDeploymentReadiness({
    buildSha: (env as unknown as Record<string, string | undefined>)
      .AI_BUILD_SHA,
    configReadiness: buildAiReadiness(getAiRuntimeConfig()),
    checkDatabaseSafetyContract: () => repository.hasRequiredSafetyContract(),
    onDatabaseError: (error) => {
      console.error("AI readiness database safety probe failed", { error });
    },
  });

  res.set("Cache-Control", "no-store");
  res.status(readiness.ready ? 200 : 503).json(readiness);
};
