import { PrismaClient } from "@prisma/client";
import { env, prisma } from "wasp/server";
import { loadAiRuntimeConfig } from "./config";
import { OpenAiSdkTransport } from "./openAiTransport";
import { PrismaAiControlRepository } from "./prismaRepository";
import { OpenAiScheduleProvider } from "./provider";
import { AiGenerationService } from "./service";

const config = loadAiRuntimeConfig(
  env as unknown as Record<string, string | undefined>,
);
const recoveryPrisma = new PrismaClient();
const repository = new PrismaAiControlRepository(prisma, recoveryPrisma);
let service: AiGenerationService | undefined;

export function getAiControlRepository(): PrismaAiControlRepository {
  return repository;
}

export function getAiRuntimeConfig() {
  return config;
}

export function getAiGenerationService(): AiGenerationService {
  if (!service) {
    const serverEnv = env as unknown as Record<string, string | undefined>;
    const transport = new OpenAiSdkTransport(
      env.OPENAI_API_KEY,
      config,
      serverEnv.OPENAI_BASE_URL,
    );
    const provider = new OpenAiScheduleProvider(transport, config);
    service = new AiGenerationService(repository, provider, config);
  }
  return service;
}
