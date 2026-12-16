import assert from "node:assert/strict";
import { mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { localTunnel } from "./local-tunnel.mjs";
import { insertIngress } from "./publisher.mjs";

test("validates before replacing YAML, preserves comments and restores the original bytes", async () => {
  const directory = await mkdtemp(join(tmpdir(), "cfp-local-tunnel-"));
  const path = join(directory, "config.yml");
  const tunnel = "10000000-0000-4000-8000-000000000001";
  const source = `# Preserve this comment
tunnel: ${tunnel}
credentials-file: C:\\private\\connector.json
ingress:
  - hostname: existing.example.test
    service: http://127.0.0.1:9090
  - service: http_status:404
`;
  const calls = [];
  let rejectValidation = true;
  try {
    await writeFile(path, source);
    const local = await localTunnel({ tunnel, localConfig: path, cloudflaredBin: "cloudflared.exe" }, {
      replace: rename,
      execute: async (file, args) => {
        calls.push(file);
        if (file === "cloudflared.exe") {
          assert.equal(args.at(-1), "validate");
          if (rejectValidation) throw new Error("invalid candidate");
        }
      },
    });
    const { config: original } = await local.read();
    const candidate = insertIngress(original, "new.example.test", 5186);
    await assert.rejects(local.apply(candidate), /invalid candidate/);
    assert.equal(await readFile(path, "utf8"), source);
    rejectValidation = false;
    await local.apply(candidate);
    assert.deepEqual((await local.read()).config, candidate);
    assert.match(await readFile(path, "utf8"), /# Preserve this comment/);
    await local.apply(original);
    assert.equal(await readFile(path, "utf8"), source);
    assert.deepEqual(calls, ["cloudflared.exe", "cloudflared.exe", "powershell.exe", "cloudflared.exe", "powershell.exe"]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
