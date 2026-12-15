import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import { test } from "node:test";
import { probe, recoveryPlan, systemState, updateIncidents } from "./agent.mjs";

const policy = {
  environment: "production", recovery: "start",
  local: { url: "http://localhost" }, public: { url: "https://example.test" },
};
const db = { id: "a".repeat(64), state: "running", health: "healthy" };
const app = { id: "b".repeat(64), state: "exited", health: null };
const eligible = { attempts: 0, consecutive: 2, nextAttempt: 0 };

test("requires two failures and a healthy database before starting the app", () => {
  assert.equal(recoveryPlan(policy, [db, app], "unavailable", eligible, 10), app.id);
  assert.equal(recoveryPlan(policy, [{ ...db, health: "starting" }, app], "unavailable", eligible, 10), null);
  assert.equal(recoveryPlan(policy, [db, app], "unavailable", { ...eligible, consecutive: 1 }, 10), null);
  assert.equal(recoveryPlan(policy, [{ ...db, state: "exited" }, app], "unavailable", eligible, 10), db.id);
});

test("blocks retries, disabled systems, maintenance, staging and ambiguous container matches", () => {
  assert.equal(recoveryPlan(policy, [db, app], "unavailable", { ...eligible, attempts: 3 }, 10), null);
  assert.equal(recoveryPlan(policy, [db, app], "unavailable", { ...eligible, nextAttempt: 11 }, 10), null);
  assert.equal(recoveryPlan(policy, [db, null], "unavailable", eligible, 10), null);
  for (const change of [{ environment: "staging" }, { environment: "disabled" }, { maintenance: true }]) {
    assert.equal(recoveryPlan({ ...policy, ...change }, [db, app], "unavailable", eligible, 10), null);
  }
});

test("does not infer availability from Docker running alone", () => {
  assert.equal(systemState(policy, null, null, null), "unknown");
  assert.equal(systemState(policy, [db, { ...app, state: "running" }], null, null), "unknown");
  assert.equal(systemState(policy, [db, app], null, null), "unavailable");
  assert.equal(systemState(policy, [db, { ...app, state: "restarting" }], null, null), "unavailable");
  assert.equal(systemState({ ...policy, maintenance: true }, [db, app], null, null), "maintenance");
  assert.equal(systemState({ ...policy, environment: "disabled" }, [db, app], null, null), "disabled");
});

test("classifies real HTTP 502 and configured 404 separately", async () => {
  const server = createServer((request, response) => {
    response.writeHead(request.url === "/not-found" ? 404 : 502);
    response.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address();
  try {
    const local = await probe({ url: `http://127.0.0.1:${port}/not-found`, expected: [404] });
    const external = await probe({ url: `http://127.0.0.1:${port}/bad-gateway` });
    assert.equal(local.ok, true);
    assert.equal(external.reason, "http_502");
    assert.equal(systemState(policy, [db, { ...app, state: "running" }], local, external), "degraded");
  } finally {
    server.close();
  }
});

test("groups a Docker outage and closes it when Docker comes back", () => {
  const systems = [{ config: { project: "panel" }, state: "unknown" }];
  const t1 = "2026-01-01T00:00:00.000Z";
  const t2 = "2026-01-01T00:01:00.000Z";
  const first = updateIncidents([], systems, "unavailable", t1);
  const second = updateIncidents(first, systems, "unavailable", t2);
  assert.equal(second.length, 1);
  assert.equal(second[0].id, first[0].id);
  assert.deepEqual(second[0].affected, ["panel"]);
  const closed = updateIncidents(second, systems, "available", t2);
  assert.equal(closed[0].closedAt, t2);
});
