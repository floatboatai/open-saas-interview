import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { nanoid } from "nanoid";
import { HttpError } from "wasp/server";
import { type ServeBlogMedia, type UploadBlogMedia } from "wasp/server/api";

// Local-disk media storage for blog images. We deliberately skip S3 here so the
// feature runs with zero external configuration: images are written under
// MEDIA_DIR and served back through a public proxy route, giving stable,
// *permanent* URLs that embed directly in Markdown — unlike S3 signed URLs,
// which expire and can't be baked into published content.
//
//   POST /api/blog-media          (auth) — raw image body -> { key, url }
//   GET  /api/blog-media/:key     (public) — streams the stored image back
//
// The upload receives the raw file bytes (Content-Type: image/*) rather than a
// multipart form, so no parser dependency is needed: Wasp's global
// express.json()/urlencoded() only consume their own content-types and leave
// the image stream untouched for us to read.

const MEDIA_DIR = path.resolve(
  process.env.BLOG_MEDIA_DIR ?? path.join(process.cwd(), "blog-media"),
);
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB per image.

const EXT_BY_MIME: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
};
const MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
};

// Only nanoid's default alphabet plus one extension segment — anchors the
// serve-route allowlist below and rules out path-traversal keys.
const KEY_RE = /^[A-Za-z0-9_-]+\.(png|jpe?g|webp|gif)$/;

// Read the raw request stream into a Buffer, aborting past the size cap so a
// large upload can't exhaust memory.
function readBody(
  req: NodeJS.ReadableStream,
  limit: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, "Image exceeds the 5 MB limit."));
        (req as unknown as { destroy: () => void }).destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export const uploadBlogMedia: UploadBlogMedia = async (req, res, context) => {
  // Route is registered as "ALL" (so the cors middleware handles the CORS
  // preflight — see blog-cms.wasp.ts). cors already answers OPTIONS before we
  // get here; reject any other non-POST method explicitly.
  if (req.method !== "POST") throw new HttpError(405, "Method not allowed.");
  if (!context.user) throw new HttpError(401);

  const mime = (req.headers["content-type"] ?? "")
    .split(";")[0]
    .trim()
    .toLowerCase();
  const ext = EXT_BY_MIME[mime];
  if (!ext) {
    throw new HttpError(415, "Unsupported image type. Use PNG, JPEG, WebP or GIF.");
  }

  const buffer = await readBody(req, MAX_BYTES);
  if (buffer.length === 0) throw new HttpError(400, "Empty upload.");

  await fsp.mkdir(MEDIA_DIR, { recursive: true });
  const key = `${nanoid()}.${ext}`;
  await fsp.writeFile(path.join(MEDIA_DIR, key), buffer);

  // Relative path; the client prepends its API origin (config.apiUrl) so the
  // embedded URL points at the server that actually serves the bytes.
  res.json({ key, url: `/api/blog-media/${key}` });
};

export const serveBlogMedia: ServeBlogMedia = async (req, res) => {
  const key = String(req.params.key ?? "");
  if (!KEY_RE.test(key)) throw new HttpError(400, "Invalid media key.");

  const filePath = path.join(MEDIA_DIR, key);
  // Defense-in-depth: the regex already blocks separators, but confirm the
  // resolved path stays inside MEDIA_DIR before touching the filesystem.
  if (!path.resolve(filePath).startsWith(MEDIA_DIR + path.sep)) {
    throw new HttpError(400, "Invalid media key.");
  }
  if (!fs.existsSync(filePath)) throw new HttpError(404, "Media not found.");

  const ext = key.split(".").pop()!.toLowerCase();
  res.set("Content-Type", MIME_BY_EXT[ext] ?? "application/octet-stream");
  // Content is immutable (keys are unique per upload), so cache aggressively.
  res.set("Cache-Control", "public, max-age=31536000, immutable");
  // The app's global helmet defaults stamp every server response with
  // `Cross-Origin-Resource-Policy: same-origin`, which makes the browser BLOCK
  // this image when it's embedded via <img> from the web origin (:3000 ≠ :3001)
  // — fetch/XHR pass via CORS, but <img> is governed by CORP. Relax it to
  // `cross-origin` so published posts' images load from any origin.
  res.set("Cross-Origin-Resource-Policy", "cross-origin");
  fs.createReadStream(filePath).pipe(res);
};
