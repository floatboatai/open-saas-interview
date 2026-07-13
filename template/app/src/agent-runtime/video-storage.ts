import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";

export type PublishedVideoObject = {
  key: string;
  sizeBytes: number;
};

export type VideoDownloadTarget =
  | { kind: "local"; path: string }
  | { kind: "redirect"; url: string };

/** Keeps durable video jobs independent from local disk or S3 publication. */
export interface VideoObjectStore {
  publish(
    sourcePath: string,
    key: string,
    mimeType: string,
  ): Promise<PublishedVideoObject>;
  delete(key: string): Promise<void>;
  getDownloadTarget(key: string): Promise<VideoDownloadTarget>;
}

/** Publishes private files beneath a configured non-public directory. */
export class LocalVideoObjectStore implements VideoObjectStore {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);
  }

  /** Copies to a sibling temporary file before an atomic rename. */
  async publish(
    sourcePath: string,
    key: string,
    mimeType: string,
  ): Promise<PublishedVideoObject> {
    void mimeType;
    const destination = this.resolveKey(key);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    await mkdir(dirname(destination), { recursive: true });
    try {
      await copyFile(sourcePath, temporary);
      await rename(temporary, destination);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
    return { key, sizeBytes: (await stat(destination)).size };
  }

  /** Removes one private object idempotently. */
  async delete(key: string): Promise<void> {
    await rm(this.resolveKey(key), { force: true });
  }

  /** Returns an authorized local path for streaming by the API handler. */
  async getDownloadTarget(key: string): Promise<VideoDownloadTarget> {
    const path = this.resolveKey(key);
    await stat(path);
    return { kind: "local", path };
  }

  /** Rejects absolute paths and traversal outside the configured root. */
  private resolveKey(key: string): string {
    if (!key || key.startsWith("/") || normalize(key).startsWith("..")) {
      throw new Error("Invalid video storage key");
    }
    const path = resolve(join(this.root, key));
    if (path !== this.root && !path.startsWith(`${this.root}${sep}`)) {
      throw new Error("Video storage key escapes its root");
    }
    return path;
  }
}

/** Publishes private objects and creates ten-minute signed download URLs. */
export class S3VideoObjectStore implements VideoObjectStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
    private readonly prefix: string,
  ) {}

  /** Uploads one object under the server-controlled prefix. */
  async publish(
    sourcePath: string,
    key: string,
    mimeType: string,
  ): Promise<PublishedVideoObject> {
    const storageKey = this.toStorageKey(key);
    const file = await stat(sourcePath);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: storageKey,
        Body: createReadStream(sourcePath),
        ContentType: mimeType,
      }),
    );
    return { key, sizeBytes: file.size };
  }

  /** Deletes one private S3 object idempotently. */
  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: this.toStorageKey(key),
      }),
    );
  }

  /** Returns a short-lived URL without exposing bucket credentials. */
  async getDownloadTarget(key: string): Promise<VideoDownloadTarget> {
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: this.toStorageKey(key),
      }),
      { expiresIn: 10 * 60 },
    );
    return { kind: "redirect", url };
  }

  /** Adds the configured prefix to an application-owned relative key. */
  private toStorageKey(key: string): string {
    if (!key || key.startsWith("/") || normalize(key).startsWith("..")) {
      throw new Error("Invalid video storage key");
    }
    return `${this.prefix.replace(/^\/+|\/+$/g, "")}/${key}`;
  }
}
