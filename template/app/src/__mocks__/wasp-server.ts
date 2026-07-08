/** Wasp server mock — 仅提供 HttpError 和 prisma 空壳 */
export class HttpError extends Error {
  public readonly statusCode: number;
  constructor(statusCode: number, message?: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "HttpError";
    this.statusCode = statusCode;
  }
}

export const prisma = {
  $transaction: async (fn: (tx: unknown) => Promise<void>) =>
    fn({
      user: {
        updateMany: async () => ({ count: 1 }),
      },
      gptResponse: {
        create: async () => ({ id: "gpt-001" }),
      },
      aiAuditLog: {
        delete: async () => ({ id: "audit-001" }),
        create: async () => ({ id: "audit-002" }),
      },
    }),
};
export const env = new Proxy(
  {},
  {
    get: (_target, prop) => process.env[String(prop)] ?? "",
  },
);
