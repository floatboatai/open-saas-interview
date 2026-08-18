import type { MiddlewareConfigFn } from "wasp/server";

// Wasp custom APIs skip CORS on OPTIONS unless an apiNamespace is declared.
export const aiApiMiddleware: MiddlewareConfigFn = (config) => config;
export const adminAiApiMiddleware: MiddlewareConfigFn = (config) => config;
