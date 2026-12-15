import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { dispatchIncidentWebhook, webhookSettings } from "./incident-webhook.mjs";

const secret = "a".repeat(32);
const start = Date.parse("2026-12-15T00:00:00Z");
const settings = webhookSettings(true, {
  CFP_INCIDENT_WEBHOOK_URL: "https://example.invalid",
  CFP_INCIDENT_WEBHOOK_SECRET: secret,
});
const incident = { id: "test", cause: "docker_unavailable", affected: ["panel"], openedAt: new Date(start).toISOString() };
const stateForTest = () => ({ enabledAt: incident.openedAt, records: {} });

test("validates HTTPS and requires a signing key", () => {
  assert.equal(webhookSettings(false, {}), null);
  for (const url of ["http://example.invalid", "https://user:pass@example.invalid", "https://example.invalid#test"]) {
    assert.throws(() => webhookSettings(true, { CFP_INCIDENT_WEBHOOK_URL: url, CFP_INCIDENT_WEBHOOK_SECRET: secret }));
  }
  assert.throws(() => webhookSettings(true, { CFP_INCIDENT_WEBHOOK_URL: "https://example.invalid" }));
});

test("delivers signed open and close events by HTTP and deduplicates after reload", async () => {
  const received = [];
  const server = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    received.push({ body: Buffer.concat(chunks).toString(), headers: request.headers });
    response.writeHead(204).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  let disk = JSON.stringify(stateForTest());
  const notify = (entry, now) => dispatchIncidentWebhook({
    incidents: [entry], state: JSON.parse(disk), settings, now,
    persist: async next => { disk = JSON.stringify(next); },
    send: (_url, options) => fetch(`http://127.0.0.1:${port}`, options),
  });
  try {
    assert.equal((await notify(incident, start)).result, "delivered");
    assert.equal(await notify(incident, start), null);
    assert.equal((await notify({ ...incident, closedAt: new Date(start + 1000).toISOString() }, start + 1000)).result, "delivered");
    assert.equal(received.length, 2);
    assert.deepEqual(received.map(({ body }) => JSON.parse(body).type), ["incident.opened", "incident.closed"]);
    for (const { headers, body } of received) {
      const expected = createHmac("sha256", secret).update(`${headers["x-cfp-timestamp"]}.${body}`).digest("hex");
      assert.equal(headers["x-cfp-signature"], `sha256=${expected}`);
      assert.equal(headers["idempotency-key"], JSON.parse(body).id);
    }
  } finally {
    server.close();
  }
});

test("honors Retry-After, preserves event identity and stops retrying after five attempts", async () => {
  const state = stateForTest();
  const ids = [];
  const notify = now => dispatchIncidentWebhook({
    incidents: [incident], state, settings, now, persist: async () => {},
    send: async (_url, options) => {
      ids.push(options.headers["Idempotency-Key"]);
      return new Response(null, { status: 429, headers: { "Retry-After": "120" } });
    },
  });
  assert.equal((await notify(start)).result, "retry_pending");
  assert.equal(await notify(start + 119_999), null);
  const retryAt = () => state.records["test:incident.opened"].retryAt;
  for (let attempt = 2; attempt < 5; attempt++) await notify(retryAt());
  assert.equal((await notify(retryAt())).result, "attempts_exhausted");
  assert.equal(await notify(retryAt() + 1), null);
  assert.equal(ids.length, 5);
  assert.equal(new Set(ids).size, 1);
});

test("skips closed historical incidents on first activation", async () => {
  const state = { enabledAt: new Date(start + 10000).toISOString(), records: {} };
  const result = await dispatchIncidentWebhook({
    incidents: [{ ...incident, closedAt: new Date(start + 500).toISOString() }],
    state, settings, now: start + 10000, persist: async () => {},
    send: async () => assert.fail("historical incident must not be sent"),
  });
  assert.equal(result, null);
});

test("waits for a retried opening before delivering the closure", async () => {
  const state = stateForTest();
  const types = [];
  const notify = (entry, now) => dispatchIncidentWebhook({
    incidents: [entry], state, settings, now, persist: async () => {},
    send: async (_url, options) => {
      types.push(JSON.parse(options.body).type);
      return new Response(null, { status: types.length === 1 ? 503 : 204 });
    },
  });
  await notify(incident, start);
  const closed = { ...incident, closedAt: new Date(start + 1000).toISOString() };
  assert.equal(await notify(closed, start + 1000), null);
  await notify(closed, start + 60000);
  await notify(closed, start + 61000);
  assert.deepEqual(types, ["incident.opened", "incident.opened", "incident.closed"]);
});
