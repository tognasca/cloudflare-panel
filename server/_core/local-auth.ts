import { createHash, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const derive = promisify(scrypt);
export const LOCAL_ADMIN_ID = "local-panel-administrator";
export const LOCAL_SESSION_MS = 8 * 60 * 60 * 1000;
const hashPattern = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/;

export function localAdminSessionAppId() {
  const hash = process.env.PANEL_LOCAL_ADMIN_HASH;
  if (!hash || !hashPattern.test(hash)) return null;
  return "local:" + createHash("sha256").update(hash).digest("hex");
}

export async function verifyLocalAdminPassword(password: string) {
  const parts = process.env.PANEL_LOCAL_ADMIN_HASH?.match(hashPattern);
  if (!parts) return false;
  const actual = await derive(password, Buffer.from(parts[1], "hex"), 64) as Buffer;
  return timingSafeEqual(actual, Buffer.from(parts[2], "hex"));
}
