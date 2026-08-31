export class HttpError extends Error {
  public statusCode: number;
  constructor(statusCode: number, message?: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

export const prisma = {};
export const env = {};
