import { randomBytes } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { decryptCloudflareToken, encryptCloudflareToken } from "./token-vault";

afterEach(() => vi.unstubAllEnvs());

it("encrypts tokens with distinct nonces and decrypts tokens on read", () => {
  vi.stubEnv("CLOUDFLARE_TOKEN_KEY", randomBytes(32).toString("base64"));
  const first = encryptCloudflareToken("private-token")!;
  const second = encryptCloudflareToken("private-token");
  expect(first).not.toBe(second);
  expect(first).not.toContain("private-token");
  expect(decryptCloudflareToken(first)).toBe("private-token");
  vi.stubEnv("CLOUDFLARE_TOKEN_KEY", randomBytes(32).toString("base64"));
  expect(() => decryptCloudflareToken(first)).toThrow();
});

it("retains legacy reads and requires encryption for a new production save", () => {
  vi.stubEnv("CLOUDFLARE_TOKEN_KEY", "");
  vi.stubEnv("NODE_ENV", "production");
  expect(decryptCloudflareToken("legacy-token")).toBe("legacy-token");
  expect(() => encryptCloudflareToken("new-token")).toThrow("CLOUDFLARE_TOKEN_KEY");
});
