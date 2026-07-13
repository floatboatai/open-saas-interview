import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

export type EncryptedPayload = {
  ciphertext: string;
  iv: string;
  authTag: string;
  keyVersion: number;
};

/** Computes a stable content fingerprint without retaining plaintext. */
export function hashText(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Encrypts sensitive text with AES-256-GCM and per-value randomness. */
export function encryptText(
  plaintext: string,
  base64Key: string,
  keyVersion: number,
  additionalData?: string,
): EncryptedPayload {
  const key = parseEncryptionKey(base64Key);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  if (additionalData) cipher.setAAD(Buffer.from(additionalData, "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
    keyVersion,
  };
}

/** Decrypts sensitive text and verifies its GCM authentication tag. */
export function decryptText(
  payload: EncryptedPayload,
  base64Key: string,
  additionalData?: string,
): string {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    parseEncryptionKey(base64Key),
    Buffer.from(payload.iv, "base64"),
  );
  if (additionalData) decipher.setAAD(Buffer.from(additionalData, "utf8"));
  decipher.setAuthTag(Buffer.from(payload.authTag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(payload.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

/** Parses and validates the configured 32-byte AES key. */
function parseEncryptionKey(base64Key: string): Buffer {
  const key = Buffer.from(base64Key, "base64");
  if (key.length !== 32) {
    throw new Error("AI_AGENT_ENCRYPTION_KEY must decode to exactly 32 bytes");
  }
  return key;
}
