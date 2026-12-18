import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:net";
import { test } from "node:test";
import { parsePublicationTool, runPublicationTool } from "./publication-tools.mjs";

test("checks a host TCP port with a real listener and confirms it is available after release", async () => {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = server.address().port;
  try {
    const result = await runPublicationTool({ type: "ports", port });
    assert.equal(result.available, false);
    assert.equal(result.ports.includes(port), false);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  }
  assert.equal((await runPublicationTool({ type: "ports", port })).available, true);
});

test("resolves a registry tag to its manifest digest and checks the configured registry allowlist", async () => {
  const digest = "sha256:" + "a".repeat(64);
  const settings = { imagePrefixes: ["ghcr.io/example"] };
  const image = "ghcr.io/example/site:1.2";
  const actual = await runPublicationTool({ type: "digest", image }, settings, async args => {
    assert.deepEqual(args, ["buildx", "imagetools", "inspect", image]);
    return { stdout: `Name: ${image}\nDigest: ${digest}\n` };
  });
  assert.deepEqual(actual, { image: `ghcr.io/example/site@${digest}` });
  await assert.rejects(runPublicationTool({ type: "digest", image: "ghcr.io/other/site:1.2" }, settings));
  assert.throws(() => parsePublicationTool({ type: "digest", image: "--help" }));
});
