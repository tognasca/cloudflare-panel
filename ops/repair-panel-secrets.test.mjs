import assert from "node:assert/strict";
import { randomBytes, scryptSync } from "node:crypto";
import { test } from "node:test";
import { parseEnv } from "node:util";
import { prepareRotation } from "./repair-panel-secrets.mjs";

test("rotates exposed credentials and repairs an invalid token encryption key", () => {
  const plan = prepareRotation("POSTGRES_PASSWORD=fictitious\nCLOUDFLARE_TOKEN_KEY=invalid\nINFRA_SNAPSHOT_DIR=C:/example\n");
  const config = parseEnv(plan.next);
  assert.equal(config.INFRA_SNAPSHOT_DIR, "C:/example");
  assert.equal(config.POSTGRES_PASSWORD, plan.password);
  assert.notEqual(config.POSTGRES_PASSWORD, plan.oldPassword);
  assert.equal(Buffer.from(config.CLOUDFLARE_TOKEN_KEY, "base64").length, 32);
  assert.equal(plan.replacedKey, true);
  const [, salt, hash] = config.PANEL_LOCAL_ADMIN_HASH.split(":");
  assert.equal(scryptSync(plan.adminPassword, Buffer.from(salt, "hex"), 64).toString("hex"), hash);
  assert.equal(plan.next.includes(plan.adminPassword), false);
});

test("keeps an existing valid vault key and requires a usable database credential", () => {
  const key = randomBytes(32).toString("base64");
  const plan = prepareRotation(`POSTGRES_PASSWORD=fictitious\nCLOUDFLARE_TOKEN_KEY=${key}\n`);
  assert.equal(parseEnv(plan.next).CLOUDFLARE_TOKEN_KEY, key);
  assert.equal(plan.replacedKey, false);
  assert.throws(() => prepareRotation("POSTGRES_PASSWORD="));
});
