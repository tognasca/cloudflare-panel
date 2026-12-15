import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const prefix = "enc:v1:";

function tokenKey() {
  const value = process.env.CLOUDFLARE_TOKEN_KEY;
  if (!value) return null;
  const key = Buffer.from(value, "base64");
  if (key.length !== 32) throw new Error("CLOUDFLARE_TOKEN_KEY must encode 32 bytes");
  return key;
}

export function encryptCloudflareToken(token: string | null | undefined) {
  if (!token) return token;
  const key = tokenKey();
  if (!key) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("Configure CLOUDFLARE_TOKEN_KEY antes de salvar o token");
    }
    return token;
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  const ciphertext = Buffer.concat([cipher.update(token, "utf8"), cipher.final()]);
  return prefix + Buffer.concat([nonce, cipher.getAuthTag(), ciphertext]).toString("base64");
}

export function decryptCloudflareToken(value: string | null) {
  if (!value?.startsWith(prefix)) return value;
  const key = tokenKey();
  if (!key) throw new Error("CLOUDFLARE_TOKEN_KEY is required to read the encrypted token");
  const payload = Buffer.from(value.slice(prefix.length), "base64");
  if (payload.length <= 28) throw new Error("Invalid Cloudflare token ciphertext");
  const decipher = createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
  decipher.setAuthTag(payload.subarray(12, 28));
  return Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8");
}
