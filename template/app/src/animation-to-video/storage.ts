import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { randomUUID } from "crypto";
import { mkdir, readFile, writeFile } from "fs/promises";
import * as os from "os";
import * as path from "path";
import { env } from "wasp/server";
import { s3Client } from "../file-upload/s3Utils";

export type StoragePutResult = { path: string };

export interface Storage {
  put(args: {
    key: string;
    body: Buffer | string;
    contentType: string;
    userId: string;
  }): Promise<StoragePutResult>;

  get(args: { path: string }): Promise<Buffer>;

  getReadableLocalPath(args: { path: string }): Promise<string>;
}

function getUploadsRoot(): string {
  const cwd = process.cwd();
  if (cwd.includes(`${path.sep}.wasp${path.sep}`)) {
    return path.resolve(cwd, "../../../uploads");
  }
  return path.resolve(cwd, "uploads");
}

class LocalFileStorage implements Storage {
  async put(args: {
    key: string;
    body: Buffer | string;
    contentType: string;
    userId: string;
  }): Promise<StoragePutResult> {
    const filePath = path.join(getUploadsRoot(), args.key);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, args.body);
    return { path: filePath };
  }

  async get(args: { path: string }): Promise<Buffer> {
    return readFile(args.path);
  }

  async getReadableLocalPath(args: { path: string }): Promise<string> {
    return args.path;
  }
}

class WaspFileStorage implements Storage {
  async put(args: {
    key: string;
    body: Buffer | string;
    contentType: string;
    userId: string;
  }): Promise<StoragePutResult> {
    const s3Key = `${args.userId}/${args.key.replace(/\//g, "-")}-${randomUUID()}`;
    const body = typeof args.body === "string" ? Buffer.from(args.body, "utf8") : args.body;
    await s3Client.send(
      new PutObjectCommand({
        Bucket: env.AWS_S3_FILES_BUCKET,
        Key: s3Key,
        Body: body,
        ContentType: args.contentType,
      }),
    );
    return { path: s3Key };
  }

  async get(args: { path: string }): Promise<Buffer> {
    const response = await s3Client.send(
      new GetObjectCommand({
        Bucket: env.AWS_S3_FILES_BUCKET,
        Key: args.path,
      }),
    );
    const bytes = await response.Body?.transformToByteArray();
    if (!bytes) {
      throw new Error(`Empty S3 object for key: ${args.path}`);
    }
    return Buffer.from(bytes);
  }

  async getReadableLocalPath(args: { path: string }): Promise<string> {
    const buffer = await this.get(args);
    const tempPath = path.join(os.tmpdir(), `animation-${randomUUID()}${path.extname(args.path) || ".bin"}`);
    await writeFile(tempPath, buffer);
    return tempPath;
  }
}

export function getStorage(): Storage {
  return env.ANIMATION_STORAGE === "wasp" ? new WaspFileStorage() : new LocalFileStorage();
}
