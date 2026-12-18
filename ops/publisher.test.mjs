import assert from "node:assert/strict";
import { test } from "node:test";
import { composeFor, insertIngress } from "./publisher.mjs";
import { parsePublication, signPublication, verifyPublication } from "./publish-protocol.mjs";

const spec = {
  name: "site", image: `ghcr.io/org/app@sha256:${"a".repeat(64)}`,
  hostname: "site.example.com", port: 5186, containerPort: 3000, healthPath: "/health", postgres: true,
};

test("only accepts structured publication requests and rejects a modified envelope", () => {
  const key = "p".repeat(32);
  const job = { spec: parsePublication(spec) };
  const envelope = signPublication(job, key);
  assert.deepEqual(verifyPublication(envelope, key), job);
  assert.throws(() => verifyPublication({ ...envelope, body: envelope.body.replace("5186", "5187") }, key));
  for (const change of [{ image: "latest" }, { name: "../app" }, { port: 22 }, { healthPath: "//elsewhere" }]) {
    assert.throws(() => parsePublication({ ...spec, ...change }));
  }
});

test("keeps the database on the Compose network and binds the application to loopback", () => {
  const config = composeFor(spec, "test");
  assert.deepEqual(config.services.app.ports, ["127.0.0.1:5186:3000"]);
  assert.equal(config.services.db.ports, undefined);
  assert.deepEqual(config.services.db.volumes, ["database:/var/lib/postgresql/data"]);
  assert.equal(config.services.app.depends_on.db.condition, "service_healthy");
  assert.equal(composeFor({ ...spec, postgres: false }, "test").services.db, undefined);
});

test("adds one route before fallback and rejects pre-existing or shadowed hosts", () => {
  const old = { hostname: "old.example.com", service: "http://localhost:4000", originRequest: { noTLSVerify: true } };
  const tail = { service: "http_status:404" };
  const source = { ingress: [old, tail], originRequest: { connectTimeout: 10 } };
  const result = insertIngress(source, spec.hostname, spec.port);
  assert.deepEqual(result.ingress, [old, { hostname: spec.hostname, service: "http://127.0.0.1:5186" }, tail]);
  assert.deepEqual(source.ingress, [old, tail]);
  assert.throws(() => insertIngress(result, spec.hostname, spec.port));
  assert.throws(() => insertIngress({ ingress: [{ ...old, hostname: "*.example.com" }, tail] }, spec.hostname, spec.port));
});

test("a failed public probe rolls back its DNS and ingress and stops services without removing volumes", async () => {
  const { mkdtemp, rm } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { publish } = await import("./publisher.mjs");
  const folder = await mkdtemp(join(tmpdir(), "cfp-publish-test-"));
  const tunnel = "00000000-0000-4000-8000-000000000001";
  const id = "00000000-0000-4000-8000-000000000002";
  const recordId = "a".repeat(32);
  const original = { ingress: [{ service: "http_status:404" }] };
  let config = original;
  let records = [];
  const commands = [];
  const events = [];
  try {
    await publish({ id, spec }, folder, { account: "account", zone: "zone", tunnel, domain: "example.com",
      imagePrefixes: ["ghcr.io/org"] }, async status => events.push(status), {
      portAvailable: async () => true,
      docker: async args => {
        commands.push(args);
        return { stdout: "" };
      },
      checkHttp: async url => {
        if (url.startsWith("https:")) throw new Error("public probe failed");
      },
      cloudflare: async (path, method = "GET", body) => {
        if (path.endsWith(tunnel)) return { config_src: "cloudflare", status: "healthy" };
        if (path.endsWith("/configurations")) {
          if (method === "PUT") config = body.config;
          return { config };
        }
        if (path.endsWith(recordId) && method === "DELETE") { records = []; return {}; }
        if (path.includes("/dns_records?")) return records;
        if (path.endsWith("/dns_records") && method === "POST") {
          records = [{ ...body, id: recordId }];
          return records[0];
        }
        assert.fail(`Unexpected API call: ${method} ${path}`);
      },
    });
    assert.deepEqual(events, ["preflight", "starting", "local_check", "routing", "public_check", "failed_rolled_back"]);
    assert.deepEqual(config, original);
    assert.deepEqual(records, []);
    assert.equal(commands.at(-1).at(-1), "stop");
    assert.equal(commands.some(command => command.includes("down") || command.includes("-v")), false);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
